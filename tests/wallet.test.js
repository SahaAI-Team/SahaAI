import { test } from "node:test";
import assert from "node:assert/strict";
import { firstMonthSalary, quoteDeposit, toPaise, toRupees } from "../src/services/wallet-service.js";

const per = (rate) => ({ pay_type: "per_visit", pay_rate: rate, paid_leaves: 0 });

test("one-time visit: deposit is 20% of the single visit", () => {
  const b = { schedule_type: "one_time", start_date: "2026-12-05", start_time: "09:00", end_time: "11:00" };
  assert.equal(firstMonthSalary(b, per(500)), 500);
  assert.deepEqual(quoteDeposit(b, per(500)), { base: 500, percent: 20, amount: 100 });
});

test("daily recurring: 30 visits in the first 30 days", () => {
  const b = { schedule_type: "recurring", frequency: "daily", start_date: "2026-12-01", start_time: "07:00", end_time: "09:00" };
  assert.equal(firstMonthSalary(b, per(300)), 9000);
  assert.equal(quoteDeposit(b, per(300)).amount, 1800);
});

test("weekly recurring stops at the end date", () => {
  const b = { schedule_type: "recurring", frequency: "weekly", start_date: "2026-12-01", end_date: "2026-12-10", start_time: "07:00", end_time: "09:00" };
  assert.equal(firstMonthSalary(b, per(400)), 800); // 1 Dec and 8 Dec
});

test("monthly salary: deposit is 20% of the monthly salary, rounded up", () => {
  const b = { schedule_type: "recurring", frequency: "daily", start_date: "2026-12-18" };
  assert.equal(quoteDeposit(b, { pay_type: "monthly", pay_rate: 6501, paid_leaves: 2 }).amount, 1301);
});

test("hourly: rate × hours × visits", () => {
  const b = { schedule_type: "hourly", frequency: null, hours: 3, start_date: "2026-12-05", start_time: "10:00", end_time: "13:00" };
  assert.equal(firstMonthSalary(b, { pay_type: "hourly", pay_rate: 150, paid_leaves: 0 }), 450);
});

test("no pay terms: no deposit", () => {
  assert.equal(quoteDeposit({ schedule_type: "one_time", start_date: "2026-12-05" }, null).amount, 0);
});

test("paise conversion is exact", () => {
  assert.equal(toPaise(216.67), 21667);
  assert.equal(toRupees(21667), 216.67);
  const gross = toPaise(500);
  const commission = Math.round((gross * 5) / 100);
  assert.equal(commission, 2500);
  assert.equal(gross - commission, 47500); // worker gets ₹475
});
