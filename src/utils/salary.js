/**
 * Salary engine (pure functions, no database access).
 *
 * A booking carries agreed pay terms:
 *   - hourly    : pay_rate ₹/hour × hours on each present day (hours from the attendance record,
 *                 else the booking's visit length, else its time window)
 *   - per_visit : pay_rate ₹ for each present day
 *   - monthly   : pay_rate ₹ per month for the scheduled days, pro-rated by attendance.
 *                 One scheduled day is worth pay_rate / (scheduled days in the whole month).
 *                 The first `paid_leaves` absences in a month are paid; further absences are deducted.
 *
 * Everything is recomputed from attendance + payments on every read, so the figure moves the moment
 * the owner marks a day (and rolls into the next day at midnight in APP_TIMEZONE).
 */
import { dayKey, daysOfMonth, monthEnd, monthStart } from "./dates.js";
import { occursOn, repeatOf, toMinutes } from "./schedule.js";

export const PAY_TYPES = ["hourly", "per_visit", "monthly"];
export const MAX_PAY_RATE = 500_000;
export const MAX_PAID_LEAVES = 10;

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Length of the booking's daily window in hours (null for legacy bookings without times). */
export const windowHours = (b) => {
  if (b.hours) return Number(b.hours);
  const s = toMinutes(b.start_time);
  const e = toMinutes(b.end_time);
  return s === null || e === null || e <= s ? null : round2((e - s) / 60);
};

/**
 * The pay terms in force for a booking: agreed terms, else (older bookings) the hourly rate
 * snapshot of an hourly booking. null = no salary agreed yet.
 */
export const resolvePayTerms = (b) => {
  if (b.pay_type && b.pay_rate != null) {
    return {
      pay_type: b.pay_type,
      pay_rate: Number(b.pay_rate),
      paid_leaves: b.pay_type === "monthly" ? Number(b.paid_leaves ?? 0) : 0,
      source: "agreed",
    };
  }
  if (b.hours && b.hourly_rate != null) {
    return { pay_type: "hourly", pay_rate: Number(b.hourly_rate), paid_leaves: 0, source: "hourly_rate" };
  }
  return null;
};

/** True if the booking repeats on `date` by its pattern, ignoring its start/end dates. */
const matchesPattern = (b, date) => {
  const repeat = repeatOf(b);
  const start = new Date(`${dayKey(b.start_date)}T00:00:00Z`);
  const d = new Date(`${date}T00:00:00Z`);
  if (!repeat) return dayKey(b.start_date) === date;
  if (repeat === "daily") return true;
  if (repeat === "weekly") return d.getUTCDay() === start.getUTCDay();
  if (repeat === "monthly") return d.getUTCDate() === start.getUTCDate();
  return false;
};

/** Number of visits the pattern has in a whole calendar month (for the monthly per-day value). */
export const patternDaysInMonth = (b, month) => daysOfMonth(month).filter((d) => matchesPattern(b, d)).length;

/**
 * Suggested pay terms for a new booking, from the worker's hourly rate.
 * Monthly is offered for recurring bookings: per-visit value × visits in a 30-day month, rounded to ₹100.
 */
export const suggestPayTerms = ({ scheduleType, frequency, hours, startTime, endTime, hourlyRate }) => {
  const rate = hourlyRate != null ? Number(hourlyRate) : null;
  if (scheduleType === "hourly") return rate == null ? null : { pay_type: "hourly", pay_rate: rate, paid_leaves: 0 };
  const len = windowHours({ hours, start_time: startTime, end_time: endTime });
  if (rate == null || !len) return null;
  const perVisit = Math.round(rate * len);
  const visits = { daily: 30, weekly: 4, monthly: 1 }[frequency] ?? null;
  return {
    pay_type: "per_visit",
    pay_rate: perVisit,
    paid_leaves: 0,
    monthly_option: scheduleType === "recurring" && visits ? Math.round((perVisit * visits) / 100) * 100 : null,
  };
};

/**
 * The worker's own price for a pay type: their hourly rate, × visit length per visit,
 * or the monthly equivalent. null when the worker has no rate (the household then makes an offer).
 */
export const listedRateFor = (schedule, payType) => {
  const s = suggestPayTerms(schedule);
  if (!s) return null;
  if (payType === "monthly") return s.monthly_option ?? null;
  return s.pay_type === payType ? s.pay_rate : null;
};

/** Validates pay terms sent by a client. Returns { terms } or { error }. */
export const validatePayTerms = ({ payType, payRate, paidLeaves }, { scheduleType, frequency } = {}) => {
  if (!PAY_TYPES.includes(payType)) return { error: `payType must be one of: ${PAY_TYPES.join(", ")}` };
  const rate = Number(payRate);
  if (!Number.isFinite(rate) || rate <= 0 || rate > MAX_PAY_RATE) {
    return { error: `payRate must be a positive amount up to ₹${MAX_PAY_RATE.toLocaleString("en-IN")}` };
  }
  if (payType === "hourly" && scheduleType && scheduleType !== "hourly") {
    return { error: "Hourly pay is only for hourly bookings; use per_visit or monthly" };
  }
  if (payType === "monthly") {
    const repeats = scheduleType === "recurring" || (scheduleType === "hourly" && frequency);
    if (scheduleType && !repeats) return { error: "Monthly salary is only for repeating bookings" };
  }
  const leaves = paidLeaves === undefined || paidLeaves === null || paidLeaves === "" ? 0 : Number(paidLeaves);
  if (!Number.isInteger(leaves) || leaves < 0 || leaves > MAX_PAID_LEAVES) {
    return { error: `paidLeaves must be a whole number from 0 to ${MAX_PAID_LEAVES}` };
  }
  return { terms: { pay_type: payType, pay_rate: round2(rate), paid_leaves: payType === "monthly" ? leaves : 0 } };
};

/**
 * Salary for one booking and one month, as of `today`.
 *
 * @param booking  booking object (start_date, end_date, schedule fields, status, closed_at, hours…)
 * @param terms    resolvePayTerms(booking) (null -> amounts are null, days still counted)
 * @param records  attendance records of this booking (any months; filtered here)
 * @param payments payments of this booking (any months; only status "paid" of this month count)
 * @param month    "YYYY-MM"
 * @param today    "YYYY-MM-DD" in the app timezone
 */
export const computeSalary = ({ booking, terms, records = [], payments = [], month, today }) => {
  const from = monthStart(month);
  const to = monthEnd(month);
  const bStart = dayKey(booking.start_date);
  const bEnd = booking.end_date ? dayKey(booking.end_date) : null;
  // A completed/cancelled booking stops accruing after the day it was closed
  const closed = ["completed", "cancelled", "rejected"].includes(booking.status)
    ? dayKey(booking.closed_at || booking.updated_at || today)
    : null;
  const rangeFrom = bStart > from ? bStart : from;
  const rangeTo = [to, bEnd, closed].filter(Boolean).sort()[0];

  const byDate = new Map(records.filter((r) => r.date >= from && r.date <= to).map((r) => [r.date, r]));
  const visitHours = windowHours(booking) ?? 0;
  const payType = terms?.pay_type ?? null;
  const rate = terms?.pay_rate ?? null;
  const fullMonthDays = patternDaysInMonth(booking, month);
  const perDay =
    payType === "monthly" ? (fullMonthDays ? rate / fullMonthDays : 0) : payType === "per_visit" ? rate : null;
  const hoursOf = (r) => Number(r?.hours ?? booking.hours ?? visitHours ?? 0);
  const valueOf = (r) =>
    rate == null ? null : payType === "hourly" ? rate * hoursOf(r) : perDay;

  let leavesLeft = terms?.paid_leaves ?? 0;
  let cumulative = 0;
  const counts = { scheduled_in_month: 0, scheduled_to_date: 0, present: 0, absent: 0, paid_leaves_used: 0, deducted_absences: 0, unmarked: 0, awaiting_owner: 0, upcoming: 0 };
  let hoursWorked = 0;
  const daily = [];

  for (const date of daysOfMonth(month)) {
    const inRange = date >= rangeFrom && date <= rangeTo;
    const scheduled = inRange && occursOn(booking, date);
    const r = byDate.get(date);
    const past = date <= today;
    let state = "off";
    let amount = 0;

    if (scheduled) counts.scheduled_in_month++;
    if (scheduled && past) counts.scheduled_to_date++;
    if (r?.request_status === "requested") counts.awaiting_owner++;

    if (r?.status === "present" && date >= bStart && (!bEnd || date <= bEnd)) {
      state = "present";
      counts.present++;
      hoursWorked += hoursOf(r);
      amount = valueOf(r) ?? 0;
    } else if (r?.status === "absent" && (scheduled || inRange)) {
      if (payType === "monthly" && leavesLeft > 0) {
        leavesLeft--;
        state = "paid_leave";
        counts.paid_leaves_used++;
        amount = perDay;
      } else {
        state = "absent";
        if (payType === "monthly") counts.deducted_absences++;
      }
      counts.absent++;
    } else if (scheduled && past) {
      state = r?.request_status === "requested" ? "awaiting_owner" : "unmarked";
      counts.unmarked++;
    } else if (scheduled) {
      state = "upcoming";
      counts.upcoming++;
    }

    cumulative += amount;
    if (scheduled || state !== "off") {
      daily.push({ date, scheduled, state, amount: rate == null ? null : round2(amount), cumulative: rate == null ? null : round2(cumulative) });
    }
  }

  const earned = rate == null ? null : round2(cumulative);
  // Projection: assume every day still open (unmarked or upcoming) gets marked present
  const openDays = counts.unmarked + counts.upcoming;
  const projected =
    rate == null ? null : round2(cumulative + openDays * (payType === "hourly" ? rate * visitHours : perDay));
  const paidPayments = payments.filter((p) => p.status === "paid" && p.month === month);
  const paid = round2(paidPayments.reduce((s, p) => s + Number(p.amount || 0), 0));

  return {
    booking_id: String(booking.id ?? booking._id),
    month,
    as_of: today,
    period: { from: rangeFrom, to: rangeTo, month_from: from, month_to: to },
    final: to < today, // the month is over (attendance can still be corrected afterwards)
    pay_terms: terms ? { pay_type: payType, pay_rate: rate, paid_leaves: terms.paid_leaves, source: terms.source } : null,
    per_day_value: perDay == null ? null : round2(perDay),
    pattern_days_in_month: fullMonthDays,
    days: counts,
    hours_worked: payType === "hourly" || booking.hours ? round2(hoursWorked) : null,
    earned,
    projected,
    deductions: payType === "monthly" ? round2(counts.deducted_absences * perDay) : null,
    paid,
    balance_due: earned == null ? null : round2(Math.max(0, earned - paid)),
    advance: earned == null ? null : round2(Math.max(0, paid - earned)),
    payments_count: paidPayments.length,
    daily,
  };
};
