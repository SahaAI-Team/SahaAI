import mongoose from "mongoose";

/**
 * Money model (all amounts in integer paise, so nothing drifts through rounding):
 *
 *  Wallet       one per user.
 *               household: balance = money topped up and free to use;
 *                          held    = booking deposits locked against live bookings.
 *               worker:    balance = earnings credited (after SahaAI's commission), withdrawable.
 *  LedgerEntry  append-only record of every change to a wallet (or to SahaAI's commission account,
 *               user_id = null). `ref` is unique, so retrying any money operation is idempotent.
 *  Payout       a transfer of a worker's balance to their bank account / UPI ID.
 */
const opts = (extra = {}) => ({
  timestamps: { createdAt: "created_at", updatedAt: "updated_at" },
  toObject: { virtuals: true, versionKey: false, transform: (_d, r) => (delete r._id, r) },
  toJSON: { virtuals: true, versionKey: false, transform: (_d, r) => (delete r._id, r) },
  ...extra,
});
const withId = (schema) => {
  schema.virtual("id").get(function () {
    return this._id.toHexString();
  });
  return schema;
};

const payoutMethodSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ["upi", "bank"], required: true },
    vpa: { type: String, default: null }, // UPI ID
    holder_name: { type: String, default: null },
    ifsc: { type: String, default: null },
    account_last4: { type: String, default: null }, // the full account number is never stored
    razorpayx_contact_id: { type: String, default: null },
    razorpayx_fund_account_id: { type: String, default: null },
    added_at: { type: Date, default: Date.now },
  },
  { _id: false },
);

const walletSchema = withId(
  new mongoose.Schema(
    {
      user_id: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
      // Can go below 0 only through a refund of money already paid out: it's then recovered from future earnings
      balance_paise: { type: Number, default: 0 },
      held_paise: { type: Number, default: 0, min: 0 },
      auto_payout: { type: Boolean, default: true }, // worker: send earnings to the bank as soon as they arrive
      payout_method: { type: payoutMethodSchema, default: null },
    },
    opts(),
  ),
);

export const LEDGER_TYPES = [
  "topup", // household added money (Razorpay)
  "deposit_hold", // balance -> held when a booking is requested
  "deposit_release", // held -> balance (booking declined/cancelled, or what's left at the end)
  "deposit_apply", // held -> paid to the worker for unpaid salary
  "wallet_payment", // household paid salary from the wallet balance
  "earning", // worker credited (salary minus commission)
  "commission", // SahaAI's cut (user_id = null)
  "payout", // worker balance sent to the bank
  "payout_reversal", // a failed payout put back into the worker's balance
  "refund", // Razorpay refunded a payment: its credits are taken back (may leave a negative balance)
];

const ledgerSchema = withId(
  new mongoose.Schema(
    {
      user_id: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null }, // null = SahaAI platform account
      type: { type: String, enum: LEDGER_TYPES, required: true },
      amount_paise: { type: Number, default: 0 }, // change to balance (signed)
      held_paise: { type: Number, default: 0 }, // change to held (signed)
      booking_id: { type: mongoose.Schema.Types.ObjectId, ref: "Booking", default: null },
      payment_id: { type: mongoose.Schema.Types.ObjectId, ref: "Payment", default: null },
      payout_id: { type: mongoose.Schema.Types.ObjectId, ref: "Payout", default: null },
      ref: { type: String, required: true, unique: true }, // idempotency key
      note: { type: String, default: null, maxlength: 300 },
    },
    opts({ timestamps: { createdAt: "created_at", updatedAt: false } }),
  ),
);
ledgerSchema.index({ user_id: 1, created_at: -1 });
ledgerSchema.index({ type: 1, created_at: -1 });

const payoutSchema = withId(
  new mongoose.Schema(
    {
      worker_id: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
      amount_paise: { type: Number, required: true, min: 100 },
      status: {
        type: String,
        enum: ["queued", "processing", "processed", "failed", "reversed"],
        default: "queued",
      },
      mode: { type: String, enum: ["razorpayx", "simulated"], required: true },
      trigger: { type: String, enum: ["auto", "manual"], default: "manual" },
      destination: { type: String, default: null }, // "UPI · ravi@okaxis" / "Bank ···· 1234"
      razorpayx_payout_id: { type: String, default: undefined },
      utr: { type: String, default: null },
      failure_reason: { type: String, default: null, maxlength: 300 },
      processed_at: { type: Date, default: null },
    },
    opts(),
  ),
);
payoutSchema.index({ worker_id: 1, created_at: -1 });
payoutSchema.index({ razorpayx_payout_id: 1 }, { unique: true, sparse: true });

export const Wallet = mongoose.model("Wallet", walletSchema);
export const LedgerEntry = mongoose.model("LedgerEntry", ledgerSchema);
export const Payout = mongoose.model("Payout", payoutSchema);
