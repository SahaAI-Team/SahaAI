import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeSalary,
  patternDaysInMonth,
  resolvePayTerms,
  suggestPayTerms,
  validatePayTerms,
  windowHours,
} from "../src/utils/salary.js";
import { daysInMonth, todayIn } from "../src/utils/dates.js";
import { signForTest, verifyPaymentSignature, verifyWebhookSignature } from "../src/utils/razorpay.js";

const daily = (over = {}) => ({
  id: "b1",
  schedule_type: "recurring",
  frequency: "daily",
  start_date: "2026-11-01",
  end_date: null,
  start_time: "08:00",
  end_time: "10:00",
  status: "accepted",
  ...over,
});
const present = (date, extra = {}) => ({ date, status: "present", request_status: "none", ...extra });
const absent = (date) => ({ date, status: "absent", request_status: "none" });

test("monthly salary accrues per present day and projects the full month", () => {
  const b = daily({ pay_type: "monthly", pay_rate: 6000, paid_leaves: 0 });
  const s = computeSalary({
    booking: b,
    terms: resolvePayTerms(b),
    records: ["2026-11-01", "2026-11-02", "2026-11-03"].map((d) => present(d)),
    month: "2026-11",
    today: "2026-11-03",
  });
  assert.equal(s.per_day_value, 200); // 6000 / 30 days
  assert.equal(s.earned, 600);
  assert.equal(s.projected, 6000); // every remaining day assumed present
  assert.equal(s.days.present, 3);
  assert.equal(s.days.upcoming, 27);
  assert.equal(s.balance_due, 600);
});

test("monthly: paid leaves are paid, further absences are deducted", () => {
  const b = daily({ pay_type: "monthly", pay_rate: 6000, paid_leaves: 2 });
  const s = computeSalary({
    booking: b,
    terms: resolvePayTerms(b),
    records: [present("2026-11-01"), absent("2026-11-02"), absent("2026-11-03"), absent("2026-11-04"), present("2026-11-05")],
    month: "2026-11",
    today: "2026-11-05",
  });
  assert.equal(s.days.paid_leaves_used, 2);
  assert.equal(s.days.deducted_absences, 1);
  assert.equal(s.earned, 800); // 2 present + 2 paid leaves = 4 × 200
  assert.equal(s.deductions, 200);
  assert.equal(s.projected, 5800); // full month minus one unpaid absence
  const leaveDays = s.daily.filter((d) => d.state === "paid_leave").map((d) => d.date);
  assert.deepEqual(leaveDays, ["2026-11-02", "2026-11-03"]); // first absences use the leave
});

test("unmarked past days are not paid until the owner marks them", () => {
  const b = daily({ pay_type: "per_visit", pay_rate: 250 });
  const s = computeSalary({ booking: b, terms: resolvePayTerms(b), records: [present("2026-11-02")], month: "2026-11", today: "2026-11-04" });
  assert.equal(s.days.unmarked, 3); // 1st, 3rd, 4th
  assert.equal(s.earned, 250);
  assert.equal(s.projected, 250 * 30);
});

test("hourly pay uses the hours on each attendance record", () => {
  const b = { ...daily({ schedule_type: "hourly", frequency: "weekly", hours: 2, hourly_rate: 150, start_date: "2026-11-02", end_time: null }) };
  const terms = resolvePayTerms(b); // older booking: falls back to hourly_rate
  assert.deepEqual(terms, { pay_type: "hourly", pay_rate: 150, paid_leaves: 0, source: "hourly_rate" });
  const s = computeSalary({
    booking: b,
    terms,
    records: [present("2026-11-02", { hours: 3 }), present("2026-11-09")],
    month: "2026-11",
    today: "2026-11-10",
  });
  assert.equal(s.hours_worked, 5);
  assert.equal(s.earned, 750);
  assert.equal(s.days.scheduled_in_month, 5); // Mondays 2, 9, 16, 23, 30
});

test("weekly monthly-salary: per day = salary / that weekday's count in the month", () => {
  const b = daily({ frequency: "weekly", start_date: "2026-11-02", pay_type: "monthly", pay_rate: 2000 });
  assert.equal(patternDaysInMonth(b, "2026-11"), 5);
  const s = computeSalary({ booking: b, terms: resolvePayTerms(b), records: [present("2026-11-02")], month: "2026-11", today: "2026-11-02" });
  assert.equal(s.earned, 400);
});

test("payments reduce the balance; overpayment shows as advance", () => {
  const b = daily({ pay_type: "per_visit", pay_rate: 300 });
  const base = { booking: b, terms: resolvePayTerms(b), records: [present("2026-11-01"), present("2026-11-02")], month: "2026-11", today: "2026-11-02" };
  const paidSome = computeSalary({ ...base, payments: [{ status: "paid", month: "2026-11", amount: 200 }, { status: "created", month: "2026-11", amount: 999 }] });
  assert.equal(paidSome.paid, 200);
  assert.equal(paidSome.balance_due, 400);
  const paidMore = computeSalary({ ...base, payments: [{ status: "paid", month: "2026-11", amount: 1000 }, { status: "paid", month: "2026-10", amount: 50 }] });
  assert.equal(paidMore.balance_due, 0);
  assert.equal(paidMore.advance, 400);
});

test("booking start mid-month and completion stop accrual outside the range", () => {
  const b = daily({ start_date: "2026-11-20", pay_type: "per_visit", pay_rate: 100, status: "completed", closed_at: "2026-11-25T10:00:00Z" });
  const s = computeSalary({ booking: b, terms: resolvePayTerms(b), records: [], month: "2026-11", today: "2026-11-28" });
  assert.equal(s.days.scheduled_in_month, 6); // 20..25
  assert.equal(s.days.upcoming, 0);
  assert.equal(s.days.unmarked, 6);
  assert.equal(s.earned, 0); // not paid until marked…
  assert.equal(s.projected, 600); // …but projected as if the owner marks them present
});

test("no salary agreed: days still counted, amounts null", () => {
  const b = daily();
  assert.equal(resolvePayTerms(b), null);
  const s = computeSalary({ booking: b, terms: null, records: [present("2026-11-01")], month: "2026-11", today: "2026-11-01" });
  assert.equal(s.earned, null);
  assert.equal(s.balance_due, null);
  assert.equal(s.days.present, 1);
});

test("pay terms validation", () => {
  assert.ok(validatePayTerms({ payType: "monthly", payRate: 6000, paidLeaves: 2 }, { scheduleType: "recurring", frequency: "daily" }).terms);
  assert.match(validatePayTerms({ payType: "monthly", payRate: 6000 }, { scheduleType: "one_time" }).error, /repeating/);
  assert.match(validatePayTerms({ payType: "hourly", payRate: 100 }, { scheduleType: "recurring" }).error, /hourly bookings/);
  assert.match(validatePayTerms({ payType: "per_visit", payRate: -1 }).error, /positive/);
  assert.match(validatePayTerms({ payType: "monthly", payRate: 10, paidLeaves: 1.5 }).error, /whole number/);
  assert.equal(validatePayTerms({ payType: "per_visit", payRate: 250, paidLeaves: 3 }).terms.paid_leaves, 0);
});

test("suggested pay from the worker's hourly rate", () => {
  assert.deepEqual(suggestPayTerms({ scheduleType: "recurring", frequency: "daily", startTime: "08:00", endTime: "10:30", hourlyRate: 120 }), {
    pay_type: "per_visit",
    pay_rate: 300,
    paid_leaves: 0,
    monthly_option: 9000,
  });
  assert.equal(suggestPayTerms({ scheduleType: "one_time", startTime: "08:00", endTime: "10:00", hourlyRate: null }), null);
  assert.equal(windowHours({ start_time: "07:00", end_time: "11:00" }), 4);
});

test("today in Asia/Kolkata rolls over at Indian midnight", () => {
  assert.equal(todayIn("Asia/Kolkata", new Date("2026-11-26T18:29:00Z")), "2026-11-26");
  assert.equal(todayIn("Asia/Kolkata", new Date("2026-11-26T18:31:00Z")), "2026-11-27");
  assert.equal(daysInMonth("2028-02"), 29);
});

test("Razorpay checkout + webhook signatures", () => {
  process.env.RAZORPAY_KEY_SECRET = "test_secret";
  process.env.RAZORPAY_WEBHOOK_SECRET = "hook_secret";
  const signature = signForTest("test_secret", "order_ABC|pay_XYZ");
  assert.ok(verifyPaymentSignature({ orderId: "order_ABC", paymentId: "pay_XYZ", signature }));
  assert.ok(!verifyPaymentSignature({ orderId: "order_ABC", paymentId: "pay_OTHER", signature }));
  assert.ok(!verifyPaymentSignature({ orderId: "order_ABC", paymentId: "pay_XYZ", signature: "nothex" }));
  const body = '{"event":"payment.captured"}';
  assert.ok(verifyWebhookSignature(body, signForTest("hook_secret", body)));
  assert.ok(!verifyWebhookSignature(body + " ", signForTest("hook_secret", body)));
});
