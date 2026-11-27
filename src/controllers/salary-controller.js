import { APIerror } from "../utils/api-error.js";
import { APIresponse } from "../utils/api-response.js";
import { asyncHandler } from "../utils/async-handler.js";
import { listBookingsForHousehold, listBookingsForWorker, setPayTerms } from "../models/booking-model.js";
import { Payment } from "../models/payment-model.js";
import { listedRateFor, resolvePayTerms, round2, validatePayTerms } from "../utils/salary.js";
import { findWorkerProfileByUserId } from "../models/worker-profile-model.js";
import { monthOf, todayIn } from "../utils/dates.js";
import { getBookingForUser, parseMonth, refreshSalary, salaryFor, salaryMonthsOf } from "../services/salary-service.js";

const SALARY_STATUSES = ["accepted", "completed"];

// GET /api/v1/bookings/:id/salary?month=YYYY-MM   (either party)
const getBookingSalary = asyncHandler(async (req, res) => {
  const booking = await getBookingForUser(req.params.id, req.user);
  const month = parseMonth(req.query.month);
  const salary = await salaryFor(booking, month);
  return res.status(200).json(
    new APIresponse(200, {
      ...salary,
      booking_status: booking.status,
      months: salaryMonthsOf(booking),
      can_edit_terms: req.user.id === String(booking.household_id) && canEditTerms(booking),
    }),
  );
});

// Terms can be set while the request is pending, or once on an older booking that has none.
// After the worker accepted agreed terms they're fixed, so the worker is never paid less than agreed.
const canEditTerms = (booking) =>
  booking.status === "pending" || (booking.status === "accepted" && resolvePayTerms(booking)?.source !== "agreed");

// PATCH /api/v1/bookings/:id/pay-terms   (household)  { payType, payRate, paidLeaves? }
const updatePayTerms = asyncHandler(async (req, res) => {
  const booking = await getBookingForUser(req.params.id, req.user, { as: "household" });
  if (!canEditTerms(booking)) {
    throw new APIerror(
      409,
      booking.status === "accepted"
        ? "The worker has already accepted this salary. To change it, agree on it with the worker and create a new booking."
        : `Salary can't be changed on a ${booking.status} booking`,
    );
  }
  const { terms, error } = validatePayTerms(req.body ?? {}, {
    scheduleType: booking.schedule_type,
    frequency: booking.frequency,
  });
  if (error) throw new APIerror(400, error);
  // keep the worker's own price next to the offer, so they can see if it was negotiated
  const profile = await findWorkerProfileByUserId(String(booking.worker_id));
  const listed = listedRateFor(
    {
      scheduleType: booking.schedule_type,
      frequency: booking.frequency,
      hours: booking.hours,
      startTime: booking.start_time,
      endTime: booking.end_time,
      hourlyRate: booking.hourly_rate ?? profile?.hourly_rate,
    },
    terms.pay_type,
  );
  const updated = await setPayTerms(booking.id, { ...terms, listed_pay_rate: listed });
  await refreshSalary(updated, monthOf(todayIn()), "pay_terms");
  return res.status(200).json(new APIresponse(200, updated, "Salary terms saved"));
});

// GET /api/v1/salary/summary?month=YYYY-MM   (household or worker)
// Worker: what they've earned this month across bookings. Household: what they owe.
const getSalarySummary = asyncHandler(async (req, res) => {
  const month = parseMonth(req.query.month);
  const isWorker = req.user.role === "worker";
  const bookings = (isWorker ? await listBookingsForWorker(req.user.id) : await listBookingsForHousehold(req.user.id)).filter(
    (b) => SALARY_STATUSES.includes(b.status) || (b.status === "cancelled" && b.closed_at),
  );

  const rows = [];
  for (const b of bookings) {
    const { first, last } = salaryMonthsOf(b);
    if (month < first || month > last) continue;
    const s = await salaryFor(b, month);
    if (!s.pay_terms && !s.days.present && !s.days.scheduled_in_month) continue;
    rows.push({
      booking_id: b.id,
      service_type: b.service_type,
      schedule_type: b.schedule_type,
      status: b.status,
      counterpart_name: isWorker ? b.household_name : b.worker_name,
      pay_terms: s.pay_terms,
      days: s.days,
      hours_worked: s.hours_worked,
      earned: s.earned,
      projected: s.projected,
      paid: s.paid,
      balance_due: s.balance_due,
      advance: s.advance,
    });
  }
  const sum = (k) => round2(rows.reduce((t, r) => t + (r[k] ?? 0), 0));

  const recentPayments = await Payment.find({
    [isWorker ? "worker_id" : "household_id"]: req.user.id,
    purpose: { $ne: "wallet_topup" },
    status: { $in: ["paid", "refunded"] },
  })
    .sort({ paid_at: -1, created_at: -1 })
    .limit(10);

  return res.status(200).json(
    new APIresponse(200, {
      month,
      as_of: todayIn(),
      role: req.user.role,
      totals: {
        earned: sum("earned"),
        projected: sum("projected"),
        paid: sum("paid"),
        balance_due: sum("balance_due"),
        present_days: rows.reduce((t, r) => t + r.days.present, 0),
        bookings: rows.length,
        without_terms: rows.filter((r) => !r.pay_terms).length,
      },
      bookings: rows,
      recent_payments: recentPayments.map((p) => p.toObject()),
    }),
  );
});

export { getBookingSalary, updatePayTerms, getSalarySummary };
