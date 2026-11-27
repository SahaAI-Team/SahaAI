/**
 * SahaAI money flows. Every change goes through applyEntry(), which writes an append-only ledger
 * line with a unique `ref` (so retries are harmless) and moves the wallet balance atomically
 * (a debit only succeeds if the money is there).
 *
 *  household top-up (Razorpay)          → household.balance +
 *  booking requested                    → household.balance − , household.held +   (deposit)
 *  booking declined / cancelled early   → held − , balance +                       (released)
 *  salary paid (Razorpay / wallet /     → worker.balance + (amount − commission), SahaAI + commission,
 *    deposit)                              then an automatic payout if the worker has one set up
 *  booking ends / month overdue         → unpaid salary is paid from the deposit, the rest released
 *  worker withdraws                     → worker.balance − , Payout to bank/UPI (reversed if it fails)
 */
import { APIerror } from "../utils/api-error.js";
import { Booking } from "../models/booking-model.js";
import { Payment } from "../models/payment-model.js";
import { findUserById } from "../models/user-model.js";
import { LedgerEntry, Payout, Wallet } from "../models/wallet-model.js";
import { round2, windowHours } from "../utils/salary.js";
import { occursOn } from "../utils/schedule.js";
import { dayKey, monthEnd, monthOf, todayIn } from "../utils/dates.js";
import { payoutMode, sendPayout } from "../utils/payouts.js";
import { refreshSalary, salaryFor, salaryMonthsOf } from "./salary-service.js";

// ---------- settings ----------
const num = (v, d) => (v === undefined || v === "" || Number.isNaN(Number(v)) ? d : Number(v));
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
export const depositPercent = () => clamp(num(process.env.BOOKING_DEPOSIT_PERCENT, 20), 0, 100);
export const commissionPercent = () => clamp(num(process.env.PLATFORM_COMMISSION_PERCENT, 5), 0, 50);
export const depositGraceDays = () => clamp(num(process.env.DEPOSIT_GRACE_DAYS, 7), 0, 90);
export const MIN_PAYOUT_PAISE = 100; // ₹1
export const MAX_TOPUP_RUPEES = 200_000;

export const toPaise = (rupees) => Math.round(Number(rupees) * 100);
export const toRupees = (paise) => round2(paise / 100);

export class InsufficientFunds extends APIerror {
  constructor(message, details) {
    super(402, message, details ? [details] : []);
  }
}

// ---------- ledger primitive ----------
export const ensureWallet = (userId) =>
  Wallet.findOneAndUpdate({ user_id: userId }, { $setOnInsert: { user_id: userId } }, { upsert: true, returnDocument: "after" });

/**
 * Records one ledger line and applies it to the user's wallet (user_id null = SahaAI's account).
 * amount/held are signed paise. Returns { duplicate: true } if `ref` was already applied.
 */
export const applyEntry = async ({ userId = null, type, amount = 0, held = 0, ref, bookingId, paymentId, payoutId, note, allowNegative = false }) => {
  let entry;
  try {
    entry = await LedgerEntry.create({
      user_id: userId,
      type,
      amount_paise: amount,
      held_paise: held,
      ref,
      booking_id: bookingId ?? null,
      payment_id: paymentId ?? null,
      payout_id: payoutId ?? null,
      note: note ?? null,
    });
  } catch (err) {
    if (err?.code === 11000) return { duplicate: true };
    throw err;
  }
  if (!userId) return { entry };

  await ensureWallet(userId);
  const filter = { user_id: userId };
  if (amount < 0 && !allowNegative) filter.balance_paise = { $gte: -amount };
  if (held < 0) filter.held_paise = { $gte: -held };
  const wallet = await Wallet.findOneAndUpdate(filter, { $inc: { balance_paise: amount, held_paise: held } }, { returnDocument: "after" });
  if (!wallet) {
    await LedgerEntry.deleteOne({ _id: entry._id }); // nothing moved: undo the claim so it can be retried
    throw new InsufficientFunds("Not enough balance in the wallet");
  }
  return { entry, wallet };
};

// ---------- deposit ----------
const addDays = (day, n) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Salary for the booking's first 30 days (a one-time booking = its single visit). null if no pay terms. */
export const firstMonthSalary = (b, terms) => {
  if (!terms || terms.pay_rate == null) return null;
  if (terms.pay_type === "monthly") return round2(terms.pay_rate);
  const start = dayKey(b.start_date);
  const end = b.end_date ? dayKey(b.end_date) : null;
  let visits = 0;
  for (let i = 0; i < 30; i++) {
    const day = addDays(start, i);
    if (end && day > end) break;
    if (occursOn(b, day)) visits++;
  }
  const perVisit = terms.pay_type === "hourly" ? terms.pay_rate * (windowHours(b) ?? 0) : terms.pay_rate;
  return round2(perVisit * visits);
};

export const quoteDeposit = (b, terms) => {
  const base = firstMonthSalary(b, terms);
  const percent = depositPercent();
  const amount = base && percent ? Math.ceil((base * percent) / 100) : 0;
  return { base: base ?? 0, percent, amount };
};

/** Locks the deposit for a new booking. Throws 402 (InsufficientFunds) if the wallet is short. */
export const holdDeposit = async (booking, quote) => {
  if (!quote.amount) return;
  const p = toPaise(quote.amount);
  try {
    await applyEntry({
      userId: booking.household_id,
      type: "deposit_hold",
      amount: -p,
      held: p,
      ref: `dep:${booking.id}:hold`,
      bookingId: booking.id,
      note: `${quote.percent}% deposit`,
    });
  } catch (err) {
    if (err instanceof InsufficientFunds) {
      const w = await ensureWallet(booking.household_id);
      const available = toRupees(w.balance_paise);
      throw new InsufficientFunds(
        `A deposit of ₹${quote.amount} (${quote.percent}% of the first month's salary) is needed to book. Your wallet has ₹${available}.`,
        { code: "DEPOSIT_REQUIRED", required: quote.amount, available, shortfall: round2(quote.amount - available) },
      );
    }
    throw err;
  }
  await Booking.updateOne(
    { _id: booking.id },
    { $set: { deposit: { amount: quote.amount, percent: quote.percent, base: quote.base, applied: 0, released: 0, status: "held" } } },
  );
};

const depositLeft = (b) => toPaise((b.deposit?.amount ?? 0) - (b.deposit?.applied ?? 0) - (b.deposit?.released ?? 0));

/** Pays the unpaid salary of the given months from the deposit. Returns paise applied. */
const applyDepositToMonths = async (booking, months, tag) => {
  let left = depositLeft(booking);
  let applied = 0;
  for (const month of months) {
    if (left < 100) break;
    const salary = await salaryFor(booking, month);
    const take = Math.min(left, toPaise(salary.balance_due ?? 0));
    if (take < 100) continue;
    const payment = new Payment({
      purpose: "salary",
      booking_id: booking.id,
      household_id: booking.household_id,
      worker_id: booking.worker_id,
      month,
      amount: toRupees(take),
      method: "deposit",
      status: "paid",
      paid_at: new Date(),
      confirmed_by: "system",
      note: tag === "overdue" ? "Overdue salary paid from the booking deposit" : "Unpaid salary paid from the booking deposit",
    });
    const res = await applyEntry({
      userId: booking.household_id,
      type: "deposit_apply",
      held: -take,
      ref: `dep:${booking.id}:apply:${month}:${tag}`,
      bookingId: booking.id,
      paymentId: payment._id,
      note: `Salary ${month}`,
    });
    if (res.duplicate) continue;
    await payment.save();
    await Booking.updateOne({ _id: booking.id }, { $inc: { "deposit.applied": toRupees(take) } });
    await settleSalaryPayment(payment.toObject());
    await refreshSalary(booking, month, "payment");
    left -= take;
    applied += take;
  }
  return applied;
};

/**
 * Booking ended (declined, cancelled or completed): pay any unpaid salary from the deposit
 * (only if work could have happened), then return the rest to the household's wallet.
 */
export const settleDeposit = async (bookingId, { applyUnpaid }) => {
  // claim the settlement so two requests can't both release it
  const claimed = await Booking.findOneAndUpdate(
    { _id: bookingId, "deposit.status": "held" },
    { $set: { "deposit.status": "settled" } },
    { returnDocument: "after" },
  );
  if (!claimed) return null;
  let booking = claimed.toObject();
  if (applyUnpaid) {
    const { first, last } = salaryMonthsOf(booking);
    const months = [];
    for (let m = first; m <= last; m = nextMonth(m)) months.push(m);
    await applyDepositToMonths(booking, months, "final");
    booking = (await Booking.findById(bookingId)).toObject();
  }
  const left = depositLeft(booking);
  if (left > 0) {
    const res = await applyEntry({
      userId: booking.household_id,
      type: "deposit_release",
      amount: left,
      held: -left,
      ref: `dep:${booking.id}:release`,
      bookingId: booking.id,
      note: "Deposit returned",
    });
    if (!res.duplicate) await Booking.updateOne({ _id: booking.id }, { $inc: { "deposit.released": toRupees(left) } });
  }
  return (await Booking.findById(bookingId)).toObject().deposit;
};

const nextMonth = (m) => {
  const [y, mo] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 7);
};

/** Daily: months that ended more than DEPOSIT_GRACE_DAYS ago and are still unpaid get paid from the deposit. */
export const applyOverdueDeposits = async () => {
  const today = todayIn();
  const grace = depositGraceDays();
  let count = 0;
  const bookings = await Booking.find({ status: "accepted", "deposit.status": "held" });
  for (const doc of bookings) {
    const b = doc.toObject();
    const { first } = salaryMonthsOf(b);
    const overdue = [];
    for (let m = first; m < monthOf(today); m = nextMonth(m)) {
      if (addDays(monthEnd(m), grace) < today) overdue.push(m);
    }
    if (overdue.length && (await applyDepositToMonths(b, overdue, "overdue")) > 0) count++;
  }
  return count;
};

// ---------- salary split + payouts ----------
const SETTLED_METHODS = ["razorpay", "wallet", "deposit"]; // cash never passes through SahaAI

/** Credits the worker (amount − commission) and SahaAI (commission) for a paid salary payment, once. */
export const settleSalaryPayment = async (payment) => {
  if (payment.purpose === "wallet_topup" || !SETTLED_METHODS.includes(payment.method) || payment.status !== "paid") return null;
  const id = String(payment.id ?? payment._id);
  const gross = toPaise(payment.amount);
  const commission = Math.round((gross * commissionPercent()) / 100);
  const net = gross - commission;
  await applyEntry({
    userId: payment.worker_id,
    type: "earning",
    amount: net,
    ref: `pay:${id}:earn`,
    bookingId: payment.booking_id,
    paymentId: id,
    note: `Salary ${payment.month}`,
  });
  if (commission > 0) {
    await applyEntry({
      type: "commission",
      amount: commission,
      ref: `pay:${id}:fee`,
      bookingId: payment.booking_id,
      paymentId: id,
      note: `${commissionPercent()}% of ₹${payment.amount}`,
    });
  }
  await Payment.updateOne(
    { _id: id, settled_at: null },
    { $set: { commission: toRupees(commission), worker_net: toRupees(net), settled_at: new Date() } },
  );
  // "SahaAI immediately sends the money to the worker"
  autoPayout(String(payment.worker_id)).catch((err) => console.warn(`⚠️  auto payout failed: ${err.message}`));
  return { commission: toRupees(commission), net: toRupees(net) };
};

/**
 * Razorpay refunded a payment: take back what it credited, once.
 *  - wallet top-up → the household's wallet is debited
 *  - salary        → the worker's credit and SahaAI's commission are reversed. If the worker already
 *                    withdrew it, their balance goes negative and future earnings pay it back first.
 */
export const reverseRefundedPayment = async (payment) => {
  const id = String(payment.id ?? payment._id);
  if (payment.purpose === "wallet_topup") {
    return applyEntry({
      userId: payment.household_id,
      type: "refund",
      amount: -toPaise(payment.amount),
      ref: `refund:${id}`,
      paymentId: id,
      note: "Top-up refunded",
      allowNegative: true,
    });
  }
  if (!payment.settled_at) return null; // never credited (e.g. cash)
  await applyEntry({
    userId: payment.worker_id,
    type: "refund",
    amount: -toPaise(payment.worker_net ?? 0),
    ref: `refund:${id}:earn`,
    bookingId: payment.booking_id,
    paymentId: id,
    note: `Salary ${payment.month} refunded to the household`,
    allowNegative: true,
  });
  if (payment.commission > 0) {
    await applyEntry({
      type: "commission",
      amount: -toPaise(payment.commission),
      ref: `refund:${id}:fee`,
      bookingId: payment.booking_id,
      paymentId: id,
      note: "Commission reversed (refund)",
    });
  }
  return true;
};

export const creditTopup = (payment) =>
  applyEntry({
    userId: payment.household_id,
    type: "topup",
    amount: toPaise(payment.amount),
    ref: `topup:${payment.id ?? payment._id}`,
    paymentId: payment.id ?? payment._id,
    note: payment.instrument ? `Added via ${payment.instrument}` : "Added money",
  });

/** Household pays salary from its wallet balance. */
export const payFromWallet = async ({ booking, month, amount }) => {
  const payment = await Payment.create({
    purpose: "salary",
    booking_id: booking.id,
    household_id: booking.household_id,
    worker_id: booking.worker_id,
    month,
    amount,
    method: "wallet",
    status: "created",
  });
  try {
    await applyEntry({
      userId: booking.household_id,
      type: "wallet_payment",
      amount: -toPaise(amount),
      ref: `wpay:${payment.id}`,
      bookingId: booking.id,
      paymentId: payment.id,
      note: `Salary ${month}`,
    });
  } catch (err) {
    await Payment.updateOne({ _id: payment._id }, { $set: { status: "failed", failure_reason: "Not enough wallet balance" } });
    throw err instanceof InsufficientFunds ? new InsufficientFunds("Not enough money in your wallet. Add money first.") : err;
  }
  const paid = await Payment.findByIdAndUpdate(
    payment._id,
    { $set: { status: "paid", paid_at: new Date(), confirmed_by: "household" } },
    { returnDocument: "after" },
  );
  await settleSalaryPayment(paid.toObject());
  await refreshSalary(booking, month, "payment");
  return (await Payment.findById(payment._id)).toObject();
};

const describeMethod = (m) => (m?.type === "upi" ? `UPI · ${m.vpa}` : m ? `Bank ···· ${m.account_last4}` : null);

const reversePayout = async (payout, reason) => {
  await applyEntry({
    userId: payout.worker_id,
    type: "payout_reversal",
    amount: payout.amount_paise,
    ref: `po:${payout.id ?? payout._id}:rev`,
    payoutId: payout.id ?? payout._id,
    note: reason ? `Returned: ${String(reason).slice(0, 200)}` : "Payout returned",
  });
};

/** Sends (part of) a worker's balance to their payout account. amountPaise null = everything. */
export const requestPayout = async (workerId, amountPaise = null, trigger = "manual") => {
  const mode = payoutMode();
  if (mode === "off") throw new APIerror(503, "Withdrawals aren't set up on this server yet");
  const wallet = await ensureWallet(workerId);
  if (!wallet.payout_method) throw new APIerror(400, "Add your UPI ID or bank account first");
  const amount = amountPaise ?? wallet.balance_paise;
  if (amount < MIN_PAYOUT_PAISE) throw new APIerror(400, "The minimum withdrawal is ₹1");
  if (amount > wallet.balance_paise) throw new InsufficientFunds(`You can withdraw at most ₹${toRupees(wallet.balance_paise)}`);

  const payout = await Payout.create({
    worker_id: workerId,
    amount_paise: amount,
    status: "queued",
    mode,
    trigger,
    destination: describeMethod(wallet.payout_method),
  });
  try {
    await applyEntry({ userId: workerId, type: "payout", amount: -amount, ref: `po:${payout.id}`, payoutId: payout.id, note: payout.destination });
  } catch (err) {
    await Payout.deleteOne({ _id: payout._id });
    throw err;
  }

  let result;
  try {
    result = await sendPayout({ payout, method: wallet.payout_method });
  } catch (err) {
    result = { status: "failed", failure_reason: err.message };
  }
  const updated = await Payout.findByIdAndUpdate(
    payout._id,
    {
      $set: {
        status: result.status,
        razorpayx_payout_id: result.razorpayx_payout_id,
        utr: result.utr ?? null,
        failure_reason: result.failure_reason ?? null,
        processed_at: result.status === "processed" ? new Date() : null,
      },
    },
    { returnDocument: "after" },
  );
  if (["failed", "reversed"].includes(result.status)) await reversePayout(updated, result.failure_reason);
  return updated.toObject();
};

/** Pays out the worker's whole balance if they turned on automatic payouts and have an account. */
export const autoPayout = async (workerId) => {
  if (payoutMode() === "off") return null;
  const w = await ensureWallet(workerId);
  if (!w.auto_payout || !w.payout_method || w.balance_paise < MIN_PAYOUT_PAISE) return null;
  try {
    return await requestPayout(workerId, w.balance_paise, "auto");
  } catch (err) {
    if (err instanceof InsufficientFunds) return null; // another payout took it first
    throw err;
  }
};

/** RazorpayX webhook: payout.processed / payout.failed / payout.reversed. */
export const onPayoutEvent = async (entity) => {
  const payout = await Payout.findOne({ razorpayx_payout_id: entity.id });
  if (!payout) return;
  const status = entity.status === "processed" ? "processed" : entity.status === "reversed" ? "reversed" : ["failed", "rejected", "cancelled"].includes(entity.status) ? "failed" : null;
  if (!status || payout.status === status) return;
  const updated = await Payout.findByIdAndUpdate(
    payout._id,
    { $set: { status, utr: entity.utr ?? payout.utr, failure_reason: entity.failure_reason ?? null, processed_at: status === "processed" ? new Date() : payout.processed_at } },
    { returnDocument: "after" },
  );
  if (status !== "processed") await reversePayout(updated, entity.failure_reason);
};

// ---------- read models ----------
const entryOut = (e) => ({
  id: e.id ?? String(e._id),
  type: e.type,
  amount: toRupees(e.amount_paise),
  held: toRupees(e.held_paise),
  booking_id: e.booking_id ? String(e.booking_id) : null,
  note: e.note,
  created_at: e.created_at,
});
const payoutOut = (p) => ({
  id: p.id ?? String(p._id),
  amount: toRupees(p.amount_paise),
  status: p.status,
  mode: p.mode,
  trigger: p.trigger,
  destination: p.destination,
  utr: p.utr,
  failure_reason: p.failure_reason,
  created_at: p.created_at,
  processed_at: p.processed_at,
});

export const walletSummary = async (user) => {
  const w = await ensureWallet(user.id);
  const [entries, payouts, deposits] = await Promise.all([
    LedgerEntry.find({ user_id: user.id }).sort({ created_at: -1 }).limit(40).lean(),
    user.role === "worker" ? Payout.find({ worker_id: user.id }).sort({ created_at: -1 }).limit(20).lean() : [],
    user.role === "household"
      ? Booking.find({ household_id: user.id, "deposit.status": "held" }).sort({ created_at: -1 }).lean()
      : [],
  ]);
  const workerNames = new Map();
  for (const b of deposits) {
    const id = String(b.worker_id);
    if (!workerNames.has(id)) workerNames.set(id, (await findUserById(id))?.full_name ?? null);
  }
  const m = w.payout_method;
  return {
    balance: toRupees(w.balance_paise),
    held: toRupees(w.held_paise),
    auto_payout: w.auto_payout,
    payout_method: m ? { type: m.type, vpa: m.vpa, holder_name: m.holder_name, ifsc: m.ifsc, account_last4: m.account_last4, label: describeMethod(m) } : null,
    payout_mode: payoutMode(),
    deposit_percent: depositPercent(),
    commission_percent: commissionPercent(),
    deposit_grace_days: depositGraceDays(),
    deposits: deposits.map((b) => ({
      booking_id: String(b._id),
      worker_name: workerNames.get(String(b.worker_id)),
      service_type: b.service_type,
      status: b.status,
      amount: round2((b.deposit.amount ?? 0) - (b.deposit.applied ?? 0) - (b.deposit.released ?? 0)),
    })),
    entries: entries.map(entryOut),
    payouts: payouts.map(payoutOut),
  };
};

export const platformSummary = async () => {
  const [agg] = await LedgerEntry.aggregate([
    { $match: { user_id: null, type: "commission" } },
    { $group: { _id: null, total: { $sum: "$amount_paise" }, count: { $sum: 1 } } },
  ]);
  const recent = await LedgerEntry.find({ user_id: null }).sort({ created_at: -1 }).limit(20).lean();
  return {
    commission_percent: commissionPercent(),
    commission_total: toRupees(agg?.total ?? 0),
    commission_count: agg?.count ?? 0,
    recent: recent.map(entryOut),
  };
};
