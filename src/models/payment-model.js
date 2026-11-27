import mongoose from "mongoose";

/**
 * A payment from a household to a worker for one booking and one salary month.
 *  - method "razorpay": created as an order ("created"), becomes "paid" after the checkout
 *    signature is verified or Razorpay's webhook confirms it; "failed" if the attempt failed.
 *  - method "cash": recorded by the household as already paid (outside the app).
 * Only status "paid" counts towards the salary balance.
 */
function isSalary() {
  return this.purpose !== "wallet_topup";
}

const paymentSchema = new mongoose.Schema(
  {
    // "salary": pays a worker for a booking + month. "wallet_topup": a household adding money to its wallet.
    purpose: { type: String, enum: ["salary", "wallet_topup"], default: "salary" },
    booking_id: { type: mongoose.Schema.Types.ObjectId, ref: "Booking", required: isSalary },
    household_id: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    worker_id: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: isSalary },
    month: { type: String, required: isSalary, match: /^\d{4}-\d{2}$/ }, // salary month it pays for
    amount: { type: Number, required: true, min: 1 }, // rupees
    currency: { type: String, default: "INR" },
    // razorpay: online checkout · wallet: household wallet · deposit: the booking deposit · cash: outside the app
    method: { type: String, required: true, enum: ["razorpay", "wallet", "deposit", "cash"] },
    status: {
      type: String,
      required: true,
      enum: ["created", "paid", "failed", "refunded"],
      default: "created",
    },
    note: { type: String, default: null, maxlength: 300 },
    // Razorpay
    razorpay_order_id: { type: String, default: undefined },
    razorpay_payment_id: { type: String, default: undefined },
    razorpay_signature: { type: String, default: null },
    instrument: { type: String, default: null }, // upi | card | netbanking | wallet ...
    failure_reason: { type: String, default: null, maxlength: 300 },
    receipt: { type: String, default: null },
    paid_at: { type: Date, default: null },
    confirmed_by: { type: String, enum: ["checkout", "webhook", "household", "system", null], default: null },
    // Split of a salary paid through SahaAI (not cash): SahaAI's commission and what the worker was credited
    commission: { type: Number, default: null },
    worker_net: { type: Number, default: null },
    settled_at: { type: Date, default: null },
  },
  {
    timestamps: { createdAt: "created_at", updatedAt: "updated_at" },
    toObject: { virtuals: true, versionKey: false, transform: (_d, ret) => (delete ret._id, delete ret.razorpay_signature, ret) },
    toJSON: { virtuals: true, versionKey: false, transform: (_d, ret) => (delete ret._id, delete ret.razorpay_signature, ret) },
  },
);
paymentSchema.virtual("id").get(function () {
  return this._id.toHexString();
});
paymentSchema.index({ razorpay_order_id: 1 }, { unique: true, sparse: true });
paymentSchema.index({ razorpay_payment_id: 1 }, { unique: true, sparse: true });
paymentSchema.index({ booking_id: 1, month: 1, status: 1 });
paymentSchema.index({ worker_id: 1, created_at: -1 });
paymentSchema.index({ household_id: 1, created_at: -1 });

const Payment = mongoose.model("Payment", paymentSchema);

const listPaymentsForBooking = async (bookingId) =>
  (await Payment.find({ booking_id: bookingId }).sort({ created_at: -1 })).map((d) => d.toObject());

export { Payment, listPaymentsForBooking };
