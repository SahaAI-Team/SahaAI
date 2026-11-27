/**
 * Sending a worker's money to their bank account / UPI ID.
 *
 *  mode "razorpayx"  — real transfers with RazorpayX Payouts (needs a RazorpayX account:
 *                      RAZORPAYX_ACCOUNT_NUMBER, same API keys as Razorpay). Test-mode keys move no real money.
 *  mode "simulated"  — no transfer provider: payouts are marked processed instantly. Only allowed with
 *                      Razorpay TEST keys (or PAYOUT_MODE=simulated), so a live server never fakes a payout.
 *  mode "off"        — withdrawals unavailable.
 *
 * RazorpayX flow: contact (the worker) → fund account (their UPI ID or bank account) → payout.
 * Docs: https://razorpay.com/docs/api/x/payouts/
 */
import { randomUUID } from "node:crypto";
import { razorpayTestMode } from "./razorpay.js";

const cfg = () => ({
  keyId: process.env.RAZORPAY_KEY_ID?.trim() || "",
  keySecret: process.env.RAZORPAY_KEY_SECRET?.trim() || "",
  accountNumber: process.env.RAZORPAYX_ACCOUNT_NUMBER?.trim() || "",
  apiBase: (process.env.RAZORPAY_API_BASE || "https://api.razorpay.com/v1").replace(/\/+$/, ""),
  forced: process.env.PAYOUT_MODE?.trim() || "",
});

export const payoutMode = () => {
  const c = cfg();
  if (c.forced === "off") return "off";
  if (c.forced === "simulated") return "simulated";
  if (c.accountNumber && c.keyId && c.keySecret) return "razorpayx";
  if (razorpayTestMode()) return "simulated";
  return "off";
};

export class PayoutError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const call = async (method, path, body, idempotencyKey) => {
  const { keyId, keySecret, apiBase } = cfg();
  let res;
  try {
    res = await fetch(`${apiBase}${path}`, {
      method,
      headers: {
        Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`,
        "Content-Type": "application/json",
        ...(idempotencyKey ? { "X-Payout-Idempotency": idempotencyKey } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    throw new PayoutError(`RazorpayX is not reachable (${err.cause?.code || err.message})`, 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new PayoutError(data?.error?.description || `RazorpayX error ${res.status}`, res.status);
  return data;
};

/** Registers the worker's payout destination with RazorpayX; returns the ids to store. */
export const registerFundAccount = async ({ worker, method, accountNumber }) => {
  const contact = await call("POST", "/contacts", {
    name: worker.full_name,
    email: worker.email || undefined,
    contact: worker.phone || undefined,
    type: "employee",
    reference_id: String(worker.id ?? worker._id),
  });
  const fund = await call(
    "POST",
    "/fund_accounts",
    method.type === "upi"
      ? { contact_id: contact.id, account_type: "vpa", vpa: { address: method.vpa } }
      : {
          contact_id: contact.id,
          account_type: "bank_account",
          bank_account: { name: method.holder_name, ifsc: method.ifsc, account_number: accountNumber },
        },
  );
  return { razorpayx_contact_id: contact.id, razorpayx_fund_account_id: fund.id };
};

/** Maps RazorpayX payout statuses onto ours. */
export const mapPayoutStatus = (s) =>
  ({ processed: "processed", reversed: "reversed", failed: "failed", rejected: "failed", cancelled: "failed" })[s] ||
  "processing";

/**
 * Sends one payout. Returns { status, razorpayx_payout_id?, utr?, failure_reason? }.
 * `payout` is our Payout document; `method` the worker's stored payout method.
 */
export const sendPayout = async ({ payout, method }) => {
  const mode = payoutMode();
  if (mode === "simulated") {
    return { status: "processed", utr: `SIMTEST${randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}` };
  }
  if (mode !== "razorpayx") throw new PayoutError("Withdrawals aren't set up on this server", 503);
  if (!method?.razorpayx_fund_account_id) {
    throw new PayoutError("Your payout account isn't registered yet. Save it again in Earnings › Payout account.", 400);
  }
  const p = await call(
    "POST",
    "/payouts",
    {
      account_number: cfg().accountNumber,
      fund_account_id: method.razorpayx_fund_account_id,
      amount: payout.amount_paise,
      currency: "INR",
      mode: method.type === "upi" ? "UPI" : "IMPS",
      purpose: "salary",
      queue_if_low_balance: true,
      reference_id: String(payout.id ?? payout._id),
      narration: "SahaAI earnings",
    },
    String(payout.id ?? payout._id), // RazorpayX de-duplicates retries of the same payout
  );
  return {
    status: mapPayoutStatus(p.status),
    razorpayx_payout_id: p.id,
    utr: p.utr || null,
    failure_reason: p.failure_reason || p.status_details?.description || null,
  };
};
