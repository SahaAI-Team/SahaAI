import assert from "node:assert/strict";
import * as S from "../src/utils/schedule.js";
const b = (o) => ({ schedule_type: "one_time", frequency: null, start_date: "2026-11-10", end_date: null, start_time: "09:00", end_time: "11:00", ...o });
assert.equal(S.endTimeFor("22:00", 2), null); assert.equal(S.endTimeFor("09:30", 2.5), "12:00");
assert.equal(S.validateWindow("10:00", "09:00") !== null, true); assert.equal(S.validateWindow("10:00", "10:15") !== null, true); assert.equal(S.validateWindow("10:00", "11:00"), null);
// same day overlap / touching
assert.ok(S.findConflict(b({}), b({ start_time: "10:00", end_time: "12:00" })));
assert.equal(S.findConflict(b({}), b({ start_time: "11:00", end_time: "12:00" })), null);
assert.equal(S.findConflict(b({}), b({ start_date: "2026-11-11" })), null);
// daily recurring vs one-time later
assert.deepEqual(S.findConflict(b({ schedule_type: "recurring", frequency: "daily" }), b({ start_date: "2026-12-01" })), { date: "2026-12-01" });
// daily with end_date before
assert.equal(S.findConflict(b({ schedule_type: "recurring", frequency: "daily", end_date: "2026-11-20" }), b({ start_date: "2026-12-01" })), null);
// weekly: 2026-11-10 is Tuesday; 11-17 Tuesday, 11-18 Wed
assert.ok(S.findConflict(b({ schedule_type: "recurring", frequency: "weekly" }), b({ start_date: "2026-11-17" })));
assert.equal(S.findConflict(b({ schedule_type: "recurring", frequency: "weekly" }), b({ start_date: "2026-11-18" })), null);
// two weeklies on different weekdays never clash
assert.equal(S.findConflict(b({ schedule_type: "recurring", frequency: "weekly" }), b({ schedule_type: "recurring", frequency: "weekly", start_date: "2026-11-11" })), null);
// hourly legacy window from hours
assert.ok(S.findConflict(b({ schedule_type: "hourly", end_time: null, hours: 3 }), b({ start_time: "11:30", end_time: "12:30" })));
// legacy bookings without time never clash
assert.equal(S.findConflict(b({ start_time: null, end_time: null }), b({})), null);
// monthly
assert.ok(S.findConflict(b({ schedule_type: "recurring", frequency: "monthly" }), b({ start_date: "2027-01-10" })));
// availability
assert.equal(S.fitsAvailability({}, b({})), true);
assert.equal(S.fitsAvailability({ tuesday: ["morning"] }, b({})), true);
assert.equal(S.fitsAvailability({ tuesday: ["evening"] }, b({})), false);
assert.equal(S.fitsAvailability({ monday: ["morning"] }, b({})), false);
assert.equal(S.fitsAvailability({ tuesday: ["morning"] }, b({ schedule_type: "recurring", frequency: "daily" })), false);
assert.equal(S.fitsAvailability(Object.fromEntries(S.WEEKDAYS.map((d) => [d, true])), b({ schedule_type: "recurring", frequency: "daily" })), true);
assert.deepEqual(S.normalizeAvailability({ Monday: ["Morning", "morning"] }), { monday: ["morning"] });
assert.throws(() => S.normalizeAvailability({ funday: true }));
assert.equal(S.slotOf("07:30"), "morning"); assert.equal(S.slotOf("18:00"), "evening");
console.log("schedule: all passed");
