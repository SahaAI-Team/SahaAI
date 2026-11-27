/**
 * Minimal Razorpay client over its REST API (no SDK needed) + signature checks.
 *
 * Flow (Razorpay Standard Checkout):
 *  1. server: POST /v1/orders  (amount in paise)            -> order_id
 *  2. browser: checkout.js opens with key_id + order_id      -> razorpay_payment_id + razorpay_signature
 *  3. server: signature = HMAC_SHA256(order_id + "|" + payment_id, key_secret)  must match
 *  4. Razorpay webhook (optional but recommended): X-Razorpay-Signature =
 *     HMAC_SHA256(raw request body, webhook_secret)
 *
 * Test mode is free: create test keys at https://dashboard.razorpay.com (Settings › API Keys).
 */
import { createHmac, timingSafeEqual } from "node:crypto";

const cfg = () => ({
  keyId: process.env.RAZORPAY_KEY_ID?.trim() || "",
  keySecret: process.env.RAZORPAY_KEY_SECRET?.trim() || "",
  webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || "",
  apiBase: (process.env.RAZORPAY_API_BASE || "https://api.razorpay.com/v1").replace(/\/+$/, ""),
});

export const razorpayEnabled = () => Boolean(cfg().keyId && cfg().keySecret);
export const razorpayKeyId = () => cfg().keyId;
export const razorpayTestMode = () => cfg().keyId.startsWith("rzp_test_");
export const webhookConfigured = () => Boolean(cfg().webhookSecret);

export class RazorpayError extends Error {
  constructor(message, status, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const call = async (method, path, body) => {
  const { keyId, keySecret, apiBase } = cfg();
  let res;
  try {
    res = await fetch(`${apiBase}${path}`, {
      method,
      headers: {
        Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new RazorpayError(`Razorpay is not reachable (${err.cause?.code || err.message})`, 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.description || `Razorpay error ${res.status}`;
    throw new RazorpayError(msg, res.status, data?.error);
  }
  return data;
};

/** Creates an order. amountPaise must be an integer >= 100 (₹1). */
export const createOrder = ({ amountPaise, receipt, notes }) =>
  call("POST", "/orders", { amount: amountPaise, currency: "INR", receipt, notes });

export const fetchPayment = (paymentId) => call("GET", `/payments/${encodeURIComponent(paymentId)}`);

const hmacHex = (secret, data) => createHmac("sha256", secret).update(data).digest("hex");

const safeEqualHex = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  } catch {
    return false;
  }
};

/** Checks the signature checkout.js returns after a successful payment. */
export const verifyPaymentSignature = ({ orderId, paymentId, signature }) =>
  Boolean(cfg().keySecret) && safeEqualHex(hmacHex(cfg().keySecret, `${orderId}|${paymentId}`), signature);

/** Checks a webhook's X-Razorpay-Signature against the raw body. */
export const verifyWebhookSignature = (rawBody, signature) =>
  Boolean(cfg().webhookSecret) && safeEqualHex(hmacHex(cfg().webhookSecret, rawBody), signature);

/** For tests / local simulations: the signature Razorpay would send. */
export const signForTest = (secret, data) => hmacHex(secret, data);
