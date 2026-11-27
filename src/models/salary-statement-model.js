import mongoose from "mongoose";

/**
 * Snapshot of a booking's salary for one month. The live figure is always recomputed from
 * attendance (src/utils/salary.js); this snapshot is refreshed whenever attendance or a payment
 * changes and by the daily job at midnight, so there's a day-by-day record and fast overviews.
 */
const statementSchema = new mongoose.Schema(
  {
    booking_id: { type: mongoose.Schema.Types.ObjectId, ref: "Booking", required: true },
    household_id: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    worker_id: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    month: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
    pay_type: { type: String, default: null },
    pay_rate: { type: Number, default: null },
    earned: { type: Number, default: null },
    projected: { type: Number, default: null },
    paid: { type: Number, default: 0 },
    balance_due: { type: Number, default: null },
    present_days: { type: Number, default: 0 },
    absent_days: { type: Number, default: 0 },
    unmarked_days: { type: Number, default: 0 },
    hours_worked: { type: Number, default: null },
    final: { type: Boolean, default: false },
    as_of: { type: String, default: null },
    computed_at: { type: Date, default: Date.now },
  },
  {
    timestamps: { createdAt: "created_at", updatedAt: "updated_at" },
    toObject: { virtuals: true, versionKey: false, transform: (_d, ret) => (delete ret._id, ret) },
    toJSON: { virtuals: true, versionKey: false, transform: (_d, ret) => (delete ret._id, ret) },
  },
);
statementSchema.index({ booking_id: 1, month: 1 }, { unique: true });
statementSchema.index({ worker_id: 1, month: 1 });
statementSchema.index({ household_id: 1, month: 1 });

const SalaryStatement = mongoose.model("SalaryStatement", statementSchema);

const saveStatement = async (booking, s) =>
  SalaryStatement.findOneAndUpdate(
    { booking_id: booking.id, month: s.month },
    {
      $set: {
        household_id: booking.household_id,
        worker_id: booking.worker_id,
        pay_type: s.pay_terms?.pay_type ?? null,
        pay_rate: s.pay_terms?.pay_rate ?? null,
        earned: s.earned,
        projected: s.projected,
        paid: s.paid,
        balance_due: s.balance_due,
        present_days: s.days.present,
        absent_days: s.days.absent,
        unmarked_days: s.days.unmarked,
        hours_worked: s.hours_worked,
        final: s.final,
        as_of: s.as_of,
        computed_at: new Date(),
      },
    },
    { upsert: true, returnDocument: "after" },
  );

export { SalaryStatement, saveStatement };
