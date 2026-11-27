import { APIerror } from "../utils/api-error.js";
import { APIresponse } from "../utils/api-response.js";
import { asyncHandler } from "../utils/async-handler.js";
import { findUserById } from "../models/user-model.js";
import { Wallet } from "../models/wallet-model.js";
import { findWorkerProfileByUserId } from "../models/worker-profile-model.js";
import { resolvePayTerms, suggestPayTerms, validatePayTerms } from "../utils/salary.js";
import { endTimeFor, TIME_RE } from "../utils/schedule.js";
import { isValidDate } from "../utils/constraints.js";
import { payoutMode, registerFundAccount, PayoutError } from "../utils/payouts.js";
import {
  autoPayout,
  ensureWallet,
  platformSummary,
  quoteDeposit,
  requestPayout,
  toPaise,
  toRupees,
  walletSummary,
} from "../services/wallet-service.js";

// GET /api/v1/wallet   (household or worker)
const getWallet = asyncHandler(async (req, res) => {
  return res.status(200).json(new APIresponse(200, await walletSummary(req.user)));
});

// POST /api/v1/wallet/deposit-quote   (household) — same fields as POST /bookings
// What the booking deposit would be, and whether the wallet covers it.
const getDepositQuote = asyncHandler(async (req, res) => {
  const { workerId, scheduleType = "one_time", frequency, hours, startTime, endTime, startDate, endDate, payType, payRate, paidLeaves } =
    req.body ?? {};
  if (!startDate || !isValidDate(startDate)) throw new APIerror(400, "startDate must be a valid date (YYYY-MM-DD)");
  const isHourly = scheduleType === "hourly";
  const b = {
    schedule_type: scheduleType,
    frequency: frequency || null,
    start_date: startDate,
    end_date: endDate && isValidDate(endDate) ? endDate : null,
    start_time: TIME_RE.test(startTime || "") ? startTime : null,
    end_time: isHourly ? endTimeFor(startTime, Number(hours)) : endTime,
    hours: isHourly ? Number(hours) : null,
  };
  let terms = null;
  if (payType) {
    const { terms: t, error } = validatePayTerms({ payType, payRate, paidLeaves }, { scheduleType, frequency });
    if (error) throw new APIerror(400, error);
    terms = resolvePayTerms({ ...b, ...t });
  } else if (workerId) {
    // Same default as POST /bookings: no salary offered → the worker's hourly rate × visit length
    const profile = await findWorkerProfileByUserId(workerId).catch(() => null);
    const suggested = suggestPayTerms({
      scheduleType,
      frequency,
      hours: isHourly ? Number(hours) : null,
      startTime,
      endTime,
      hourlyRate: profile?.hourly_rate,
    });
    if (suggested) terms = resolvePayTerms({ ...b, pay_type: suggested.pay_type, pay_rate: suggested.pay_rate, paid_leaves: 0 });
  }
  const quote = quoteDeposit(b, terms);
  const wallet = await ensureWallet(req.user.id);
  const available = toRupees(wallet.balance_paise);
  return res.status(200).json(
    new APIresponse(200, { ...quote, available, shortfall: Math.max(0, Math.ceil(quote.amount - available)) }),
  );
});

// PUT /api/v1/wallet/payout-method   (worker)  { type: "upi", vpa } | { type: "bank", holder_name, account_number, ifsc }
const VPA_RE = /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9.\-]{1,64}$/;
const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const savePayoutMethod = asyncHandler(async (req, res) => {
  const { type } = req.body ?? {};
  let method;
  let accountNumber = null;
  if (type === "upi") {
    const vpa = String(req.body.vpa ?? "").trim();
    if (!VPA_RE.test(vpa)) throw new APIerror(400, "Enter a valid UPI ID, like name@okaxis");
    method = { type, vpa };
  } else if (type === "bank") {
    const holder = String(req.body.holder_name ?? "").trim();
    accountNumber = String(req.body.account_number ?? "").replace(/\s/g, "");
    const ifsc = String(req.body.ifsc ?? "").trim().toUpperCase();
    if (holder.length < 3 || holder.length > 100) throw new APIerror(400, "Enter the account holder's name");
    if (!/^\d{9,18}$/.test(accountNumber)) throw new APIerror(400, "Account number must be 9–18 digits");
    if (!IFSC_RE.test(ifsc)) throw new APIerror(400, "Enter a valid IFSC code, like SBIN0001234");
    method = { type, holder_name: holder, ifsc, account_last4: accountNumber.slice(-4) };
  } else {
    throw new APIerror(400, 'type must be "upi" or "bank"');
  }

  if (payoutMode() === "razorpayx") {
    try {
      const worker = await findUserById(req.user.id);
      Object.assign(method, await registerFundAccount({ worker, method, accountNumber }));
    } catch (err) {
      if (err instanceof PayoutError) throw new APIerror(err.status === 400 ? 400 : 502, `Couldn't verify the account: ${err.message}`);
      throw err;
    }
  }
  await ensureWallet(req.user.id);
  await Wallet.updateOne({ user_id: req.user.id }, { $set: { payout_method: { ...method, added_at: new Date() } } });
  autoPayout(req.user.id).catch(() => {}); // anything already earned goes out now if auto-payout is on
  return res.status(200).json(new APIresponse(200, await walletSummary(req.user), "Payout account saved"));
});

// PATCH /api/v1/wallet/settings   (worker)  { auto_payout }
const updateSettings = asyncHandler(async (req, res) => {
  if (typeof req.body?.auto_payout !== "boolean") throw new APIerror(400, "auto_payout must be true or false");
  await ensureWallet(req.user.id);
  await Wallet.updateOne({ user_id: req.user.id }, { $set: { auto_payout: req.body.auto_payout } });
  if (req.body.auto_payout) autoPayout(req.user.id).catch(() => {});
  return res.status(200).json(new APIresponse(200, await walletSummary(req.user), "Settings saved"));
});

// POST /api/v1/wallet/withdraw   (worker)  { amount? } — default: the whole balance
const withdraw = asyncHandler(async (req, res) => {
  const raw = req.body?.amount;
  let paise = null;
  if (raw !== undefined && raw !== null && raw !== "") {
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) throw new APIerror(400, "amount must be a positive number");
    paise = toPaise(n);
  }
  const payout = await requestPayout(req.user.id, paise, "manual");
  const message =
    payout.status === "processed"
      ? "Money sent to your account"
      : payout.status === "failed"
        ? `Withdrawal failed: ${payout.failure_reason ?? "unknown error"}. The money is back in your balance.`
        : "Withdrawal is being processed";
  return res.status(payout.status === "failed" ? 502 : 201).json(new APIresponse(201, { payout, wallet: await walletSummary(req.user) }, message));
});

// GET /api/v1/wallet/platform   (admin) — SahaAI's commission earned
const getPlatform = asyncHandler(async (_req, res) => {
  return res.status(200).json(new APIresponse(200, await platformSummary()));
});

export { getWallet, getDepositQuote, savePayoutMethod, updateSettings, withdraw, getPlatform };
