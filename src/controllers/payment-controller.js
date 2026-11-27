import { randomBytes } from "node:crypto";
import { APIerror } from "../utils/api-error.js";
import { APIresponse } from "../utils/api-response.js";
import { asyncHandler } from "../utils/async-handler.js";
import { findBookingById } from "../models/booking-model.js";
import { findUserById } from "../models/user-model.js";
import { Payment, listPaymentsForBooking } from "../models/payment-model.js";
import { round2 } from "../utils/salary.js";
import {
  createOrder,
  fetchPayment,
  razorpayEnabled,
  razorpayKeyId,
  razorpayTestMode,
  RazorpayError,
  verifyPaymentSignature,
  verifyWebhookSignature,
  webhookConfigured,
} from "../utils/razorpay.js";
import { getBookingForUser, parseMonth, refreshSalary, salaryFor, salaryMonthsOf } from "../services/salary-service.js";
import {
  commissionPercent,
  creditTopup,
  depositPercent,
  MAX_TOPUP_RUPEES,
  onPayoutEvent,
  payFromWallet,
  reverseRefundedPayment,
  settleSalaryPayment,
} from "../services/wallet-service.js";
import { payoutMode } from "../utils/payouts.js";

const PAYABLE_STATUSES = ["accepted", "completed"];

/** Booking + month the household may pay for, and the salary as of now. */
const loadPayable = async (req, bookingId, monthParam) => {
  const booking = await getBookingForUser(bookingId, req.user, { as: "household" });
  if (!PAYABLE_STATUSES.includes(booking.status)) {
    throw new APIerror(400, "Payments are only for accepted or completed bookings");
  }
  const month = parseMonth(monthParam);
  const { first, last } = salaryMonthsOf(booking);
  if (month < first || month > last) {
    throw new APIerror(400, `Salary for this booking can be paid for ${first} to ${last}`);
  }
  const salary = await salaryFor(booking, month);
  if (salary.earned == null) {
    throw new APIerror(400, "Set the salary for this booking first (Salary › Set salary)");
  }
  return { booking, month, salary };
};

const parseAmount = (raw, balance) => {
  if (raw === undefined || raw === null || raw === "") return balance;
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount <= 0) throw new APIerror(400, "amount must be a positive number");
  return round2(amount);
};

/**
 * Marks a payment paid exactly once (checkout verification and the webhook can race).
 * Returns the updated payment, or null if it was already paid.
 */
const markPaid = async (payment, fields) => {
  const doc = await Payment.findOneAndUpdate(
    { _id: payment.id, status: { $ne: "paid" } },
    { $set: { status: "paid", paid_at: new Date(), failure_reason: null, ...fields } },
    { returnDocument: "after" },
  );
  if (!doc) return null;
  if (doc.purpose === "wallet_topup") {
    await creditTopup(doc.toObject());
    return doc.toObject();
  }
  // salary through SahaAI: commission to the platform, the rest to the worker (and on to their bank)
  await settleSalaryPayment(doc.toObject());
  const booking = await findBookingById(String(doc.booking_id));
  if (booking) await refreshSalary(booking, doc.month, "payment");
  return (await Payment.findById(doc._id)).toObject();
};

// GET /api/v1/payments/config   (logged in) — what the app should offer
const getPaymentConfig = asyncHandler(async (_req, res) => {
  return res.status(200).json(
    new APIresponse(200, {
      razorpay: {
        enabled: razorpayEnabled(),
        key_id: razorpayEnabled() ? razorpayKeyId() : null,
        test_mode: razorpayTestMode(),
        webhook: webhookConfigured(),
      },
      currency: "INR",
      cash_enabled: true,
      wallet: {
        deposit_percent: depositPercent(),
        commission_percent: commissionPercent(),
        payout_mode: payoutMode(),
        max_topup: MAX_TOPUP_RUPEES,
      },
    }),
  );
});

// POST /api/v1/payments/order   (household)  { bookingId, month?, amount? }
// The amount defaults to — and may not exceed — the balance due for that month.
const createPaymentOrder = asyncHandler(async (req, res) => {
  if (!razorpayEnabled()) {
    throw new APIerror(503, "Online payments aren't set up on this server (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET)");
  }
  const { bookingId, month: monthParam, amount: rawAmount } = req.body ?? {};
  if (!bookingId) throw new APIerror(400, "bookingId is required");
  const { booking, month, salary } = await loadPayable(req, bookingId, monthParam);
  const amount = parseAmount(rawAmount, salary.balance_due);
  if (salary.balance_due < 1) throw new APIerror(400, "Nothing is due for this month yet");
  if (amount < 1) throw new APIerror(400, "The minimum online payment is ₹1");
  if (amount > salary.balance_due) {
    throw new APIerror(400, `You can pay at most ₹${salary.balance_due} (the amount due for ${month})`);
  }

  const receipt = `sa_${booking.id.slice(-8)}_${month.replace("-", "")}_${randomBytes(3).toString("hex")}`;
  let order;
  try {
    order = await createOrder({
      amountPaise: Math.round(amount * 100),
      receipt,
      notes: { booking_id: booking.id, month, household_id: req.user.id, worker_id: String(booking.worker_id) },
    });
  } catch (err) {
    if (err instanceof RazorpayError) {
      throw new APIerror(err.status === 401 ? 503 : 502, `Couldn't start the payment: ${err.message}`);
    }
    throw err;
  }

  const payment = await Payment.create({
    booking_id: booking.id,
    household_id: booking.household_id,
    worker_id: booking.worker_id,
    month,
    amount,
    method: "razorpay",
    status: "created",
    razorpay_order_id: order.id,
    receipt,
  });

  const [household, worker] = await Promise.all([findUserById(req.user.id), findUserById(String(booking.worker_id))]);
  return res.status(201).json(
    new APIresponse(
      201,
      {
        payment_id: payment.id,
        // everything checkout.js needs
        checkout: {
          key: razorpayKeyId(),
          order_id: order.id,
          amount: order.amount,
          currency: order.currency || "INR",
          name: "SahaAI",
          description: `Salary ${month} · ${worker?.full_name ?? "worker"}`,
          prefill: { name: household?.full_name ?? "", email: household?.email ?? "", contact: household?.phone ?? "" },
          notes: { booking_id: booking.id, month },
        },
        test_mode: razorpayTestMode(),
      },
      "Payment order created",
    ),
  );
});

// POST /api/v1/payments/verify   (household)  { razorpay_order_id, razorpay_payment_id, razorpay_signature }
const verifyPayment = asyncHandler(async (req, res) => {
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body ?? {};
  if (!orderId || !paymentId || !signature) {
    throw new APIerror(400, "razorpay_order_id, razorpay_payment_id and razorpay_signature are required");
  }
  const payment = await Payment.findOne({ razorpay_order_id: String(orderId) });
  if (!payment || String(payment.household_id) !== req.user.id) throw new APIerror(404, "Payment not found");
  if (!verifyPaymentSignature({ orderId, paymentId, signature })) {
    await Payment.updateOne({ _id: payment._id, status: "created" }, { $set: { status: "failed", failure_reason: "Signature mismatch" } });
    throw new APIerror(400, "Payment verification failed (signature mismatch). If money was debited, it will be confirmed or refunded by Razorpay.");
  }
  if (payment.status === "paid") {
    return res.status(200).json(new APIresponse(200, payment.toObject(), "Payment already confirmed"));
  }

  // The signature proves Razorpay authorised this payment for this order. Fetching the payment adds
  // the instrument (UPI/card…) and a cross-check of the amount; it's best-effort.
  let instrument = null;
  try {
    const p = await fetchPayment(paymentId);
    instrument = p.method ?? null;
    if (p.order_id && p.order_id !== orderId) throw new APIerror(400, "Payment does not belong to this order");
    if (p.amount && p.amount !== Math.round(payment.amount * 100)) {
      throw new APIerror(400, "Paid amount doesn't match the order");
    }
  } catch (err) {
    if (err instanceof APIerror) throw err;
  }

  const updated = await markPaid(payment.toObject(), {
    razorpay_payment_id: String(paymentId),
    razorpay_signature: String(signature),
    instrument,
    confirmed_by: "checkout",
  });
  const result = updated ?? (await Payment.findById(payment._id)).toObject();
  return res.status(200).json(new APIresponse(200, result, "Payment successful"));
});

// POST /api/v1/payments/:id/failed   (household)  { reason? } — checkout reported a failure/cancel
const markPaymentFailed = asyncHandler(async (req, res) => {
  const payment = await Payment.findById(req.params.id).catch(() => null);
  if (!payment || String(payment.household_id) !== req.user.id) throw new APIerror(404, "Payment not found");
  const reason = String(req.body?.reason ?? "Payment was not completed").slice(0, 300);
  const doc = await Payment.findOneAndUpdate(
    { _id: payment._id, status: "created" },
    { $set: { status: "failed", failure_reason: reason } },
    { returnDocument: "after" },
  );
  return res.status(200).json(new APIresponse(200, (doc ?? payment).toObject()));
});

// POST /api/v1/payments/cash   (household)  { bookingId, month?, amount, note? } — paid outside the app
const recordCashPayment = asyncHandler(async (req, res) => {
  const { bookingId, month: monthParam, amount: rawAmount, note } = req.body ?? {};
  if (!bookingId || rawAmount === undefined) throw new APIerror(400, "bookingId and amount are required");
  const { booking, month, salary } = await loadPayable(req, bookingId, monthParam);
  const amount = parseAmount(rawAmount, salary.balance_due);
  if (amount < 1) throw new APIerror(400, "amount must be at least ₹1");
  // Cash may exceed the current balance (an advance), but not absurdly
  if (amount > Math.max(salary.projected ?? 0, salary.balance_due ?? 0) + 1) {
    throw new APIerror(400, `That's more than this month's projected salary (₹${salary.projected})`);
  }
  if (note !== undefined && note !== null && (typeof note !== "string" || note.length > 300)) {
    throw new APIerror(400, "note must be text of at most 300 characters");
  }
  const doc = await Payment.create({
    booking_id: booking.id,
    household_id: booking.household_id,
    worker_id: booking.worker_id,
    month,
    amount,
    method: "cash",
    status: "paid",
    paid_at: new Date(),
    note: note?.trim() || null,
    confirmed_by: "household",
  });
  await refreshSalary(booking, month, "payment");
  return res.status(201).json(new APIresponse(201, doc.toObject(), "Cash payment recorded"));
});

// GET /api/v1/payments/booking/:bookingId   (either party)
const listBookingPayments = asyncHandler(async (req, res) => {
  const booking = await getBookingForUser(req.params.bookingId, req.user);
  const payments = await listPaymentsForBooking(booking.id);
  // Abandoned checkouts are noise for the worker
  const visible = req.user.id === String(booking.worker_id) ? payments.filter((p) => p.status !== "created") : payments;
  return res.status(200).json(new APIresponse(200, visible));
});

// GET /api/v1/payments/my?month=   (household or worker)
const listMyPayments = asyncHandler(async (req, res) => {
  const filter = { [req.user.role === "worker" ? "worker_id" : "household_id"]: req.user.id };
  filter.purpose = { $ne: "wallet_topup" }; // top-ups are listed in the wallet
  if (req.query.month) filter.month = parseMonth(req.query.month);
  if (req.user.role === "worker") filter.status = { $ne: "created" };
  const docs = await Payment.find(filter).sort({ created_at: -1 }).limit(200);
  return res.status(200).json(new APIresponse(200, docs.map((d) => d.toObject())));
});

// POST /api/v1/payments/topup/order   (household)  { amount } — add money to the SahaAI wallet
const createTopupOrder = asyncHandler(async (req, res) => {
  if (!razorpayEnabled()) {
    throw new APIerror(503, "Online payments aren't set up on this server (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET)");
  }
  const amount = Math.ceil(Number(req.body?.amount));
  if (!Number.isFinite(amount) || amount < 1) throw new APIerror(400, "amount must be at least ₹1");
  if (amount > MAX_TOPUP_RUPEES) throw new APIerror(400, `You can add at most ₹${MAX_TOPUP_RUPEES} at a time`);

  const receipt = `sa_top_${req.user.id.slice(-8)}_${randomBytes(3).toString("hex")}`;
  let order;
  try {
    order = await createOrder({ amountPaise: amount * 100, receipt, notes: { purpose: "wallet_topup", household_id: req.user.id } });
  } catch (err) {
    if (err instanceof RazorpayError) throw new APIerror(err.status === 401 ? 503 : 502, `Couldn't start the payment: ${err.message}`);
    throw err;
  }
  const payment = await Payment.create({
    purpose: "wallet_topup",
    household_id: req.user.id,
    amount,
    method: "razorpay",
    status: "created",
    razorpay_order_id: order.id,
    receipt,
  });
  const household = await findUserById(req.user.id);
  return res.status(201).json(
    new APIresponse(
      201,
      {
        payment_id: payment.id,
        checkout: {
          key: razorpayKeyId(),
          order_id: order.id,
          amount: order.amount,
          currency: order.currency || "INR",
          name: "SahaAI",
          description: "Add money to SahaAI wallet",
          prefill: { name: household?.full_name ?? "", email: household?.email ?? "", contact: household?.phone ?? "" },
          notes: { purpose: "wallet_topup" },
        },
        test_mode: razorpayTestMode(),
      },
      "Top-up order created",
    ),
  );
});

// POST /api/v1/payments/wallet   (household)  { bookingId, month?, amount? } — pay salary from the wallet
const payFromWalletHandler = asyncHandler(async (req, res) => {
  const { bookingId, month: monthParam, amount: rawAmount } = req.body ?? {};
  if (!bookingId) throw new APIerror(400, "bookingId is required");
  const { booking, month, salary } = await loadPayable(req, bookingId, monthParam);
  if (salary.balance_due < 1) throw new APIerror(400, "Nothing is due for this month yet");
  const amount = parseAmount(rawAmount, salary.balance_due);
  if (amount < 1) throw new APIerror(400, "The minimum payment is ₹1");
  if (amount > salary.balance_due) throw new APIerror(400, `You can pay at most ₹${salary.balance_due} (the amount due for ${month})`);
  const payment = await payFromWallet({ booking, month, amount });
  return res.status(201).json(new APIresponse(201, payment, "Paid from wallet"));
});

// POST /api/v1/payments/webhook   (Razorpay → us; raw JSON body, X-Razorpay-Signature)
const razorpayWebhook = async (req, res) => {
  if (!webhookConfigured()) return res.status(503).json({ ok: false, message: "Webhook secret not configured" });
  const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
  if (!verifyWebhookSignature(raw, req.get("x-razorpay-signature"))) {
    return res.status(400).json({ ok: false, message: "Invalid signature" });
  }
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return res.status(400).json({ ok: false, message: "Invalid JSON" });
  }

  try {
    if (event.event?.startsWith("payout.")) {
      const entity = event.payload?.payout?.entity;
      if (entity?.id) await onPayoutEvent(entity);
      return res.status(200).json({ ok: true });
    }
    const pay = event.payload?.payment?.entity;
    const order = event.payload?.order?.entity;
    const refund = event.payload?.refund?.entity;
    const orderId = pay?.order_id || order?.id;
    const payment = orderId ? await Payment.findOne({ razorpay_order_id: orderId }) : null;

    switch (event.event) {
      case "payment.captured":
      case "order.paid": {
        if (!payment || !pay) break;
        if (pay.amount !== Math.round(payment.amount * 100)) {
          console.warn(`⚠️  Razorpay webhook: amount mismatch for order ${orderId} (${pay.amount} paise)`);
          break;
        }
        await markPaid(payment.toObject(), {
          razorpay_payment_id: pay.id,
          instrument: pay.method ?? null,
          confirmed_by: "webhook",
        });
        break;
      }
      case "payment.failed":
        if (payment) {
          await Payment.updateOne(
            { _id: payment._id, status: "created" },
            { $set: { status: "failed", failure_reason: String(pay?.error_description || "Payment failed").slice(0, 300) } },
          );
        }
        break;
      case "refund.processed": {
        const refunded = refund?.payment_id ? await Payment.findOne({ razorpay_payment_id: refund.payment_id }) : null;
        if (refunded && refund.amount >= Math.round(refunded.amount * 100)) {
          await Payment.updateOne({ _id: refunded._id }, { $set: { status: "refunded" } });
          await reverseRefundedPayment(refunded.toObject()); // take back the worker credit / wallet top-up
          if (refunded.purpose === "wallet_topup") break;
          const booking = await findBookingById(String(refunded.booking_id));
          if (booking) await refreshSalary(booking, refunded.month, "payment");
        }
        break;
      }
      default:
        break; // acknowledge events we don't use
    }
  } catch (err) {
    console.error("❌ Razorpay webhook handling failed:", err);
    return res.status(500).json({ ok: false }); // Razorpay retries
  }
  return res.status(200).json({ ok: true });
};

export {
  getPaymentConfig,
  createPaymentOrder,
  createTopupOrder,
  payFromWalletHandler,
  verifyPayment,
  markPaymentFailed,
  recordCashPayment,
  listBookingPayments,
  listMyPayments,
  razorpayWebhook,
};
