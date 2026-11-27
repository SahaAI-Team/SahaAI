import { APIerror } from "../utils/api-error.js";
import { findBookingById, Booking } from "../models/booking-model.js";
import { listAttendanceForBooking } from "../models/attendance-model.js";
import { Payment } from "../models/payment-model.js";
import { saveStatement } from "../models/salary-statement-model.js";
import { computeSalary, resolvePayTerms } from "../utils/salary.js";
import { addMonths, dayKey, MONTH_RE, monthOf, todayIn } from "../utils/dates.js";
import { publishSalaryChange } from "../utils/live.js";

/** Loads a booking and checks the caller is on it (as: "household" | "worker" to require a side). */
export const getBookingForUser = async (bookingId, user, { as } = {}) => {
  const booking = await findBookingById(bookingId);
  if (!booking) throw new APIerror(404, "Booking not found");
  const isHousehold = String(booking.household_id) === user.id;
  const isWorker = String(booking.worker_id) === user.id;
  if (!isHousehold && !isWorker) throw new APIerror(403, "You do not have access to this booking");
  if (as === "household" && !isHousehold) throw new APIerror(403, "Only the booking owner can do this");
  if (as === "worker" && !isWorker) throw new APIerror(403, "Only the assigned worker can do this");
  return booking;
};

/** Validates ?month= (defaults to the current month in the app timezone). */
export const parseMonth = (month) => {
  if (month === undefined || month === "") return monthOf(todayIn());
  if (typeof month !== "string" || !MONTH_RE.test(month)) throw new APIerror(400, "month must be in YYYY-MM format");
  return month;
};

/** First and last month a booking can have salary for (last = this month, or the end/close month). */
export const salaryMonthsOf = (booking) => {
  const first = monthOf(dayKey(booking.start_date));
  const current = monthOf(todayIn());
  const ends = [current, booking.end_date && monthOf(dayKey(booking.end_date)), booking.closed_at && monthOf(dayKey(booking.closed_at))]
    .filter(Boolean)
    .sort();
  return { first, last: ends[0] < first ? first : ends[0] };
};

/** Live salary for one booking + month. */
export const salaryFor = async (booking, month) => {
  const [records, payments] = await Promise.all([
    listAttendanceForBooking(booking.id, month),
    Payment.find({ booking_id: booking.id, month, status: "paid" }).lean(),
  ]);
  return computeSalary({
    booking,
    terms: resolvePayTerms(booking),
    records,
    payments: payments.map((p) => ({ ...p, id: String(p._id) })),
    month,
    today: todayIn(),
  });
};

/**
 * Recomputes the salary after a change, stores the day's snapshot and pushes a live event to
 * both parties. Never throws: a failed snapshot must not fail the attendance/payment request.
 */
export const refreshSalary = async (booking, month, reason) => {
  try {
    const s = await salaryFor(booking, month);
    await saveStatement(booking, s);
    publishSalaryChange({
      bookingId: booking.id,
      householdId: booking.household_id,
      workerId: booking.worker_id,
      month,
      reason,
    });
    return s;
  } catch (err) {
    console.warn(`⚠️  salary refresh failed for booking ${booking.id} ${month}: ${err.message}`);
    return null;
  }
};

/** Bookings whose salary is still moving (accepted, or closed in the last ~2 months). */
export const activeSalaryBookings = async () => {
  const since = new Date(Date.now() - 62 * 86_400_000);
  const docs = await Booking.find({
    $or: [{ status: "accepted" }, { status: "completed", updated_at: { $gte: since } }],
  });
  return docs.map((d) => d.toObject());
};

export { addMonths };
