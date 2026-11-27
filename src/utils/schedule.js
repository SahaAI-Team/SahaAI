/**
 * Time-slot logic for bookings (pure functions, no database access).
 *
 * Every new booking has a daily time window: start_time–end_time ("HH:MM", same day).
 * A booking "occurs" on a date depending on its schedule:
 *   - one_time, or hourly without a repeat : only on start_date
 *   - daily                                  : every day from start_date to end_date
 *   - weekly                                 : same weekday as start_date
 *   - monthly                                : same day of the month as start_date
 * Two bookings for the same worker conflict when they occur on a common date AND
 * their time windows overlap (touching windows, e.g. 09:00-11:00 and 11:00-13:00, don't).
 */

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Named slots the UI offers as presets, and that worker availability uses. */
export const SLOTS = {
  morning: { start: "07:00", end: "11:00" },
  afternoon: { start: "12:00", end: "16:00" },
  evening: { start: "17:00", end: "21:00" },
};
export const SLOT_NAMES = [...Object.keys(SLOTS), "night"];
export const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** Search window for "do these two recurring bookings ever share a day?" */
const MAX_SCAN_DAYS = 400;
const DAY_MS = 86_400_000;

export const toMinutes = (hhmm) => {
  if (!TIME_RE.test(hhmm || "")) return null;
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

export const fromMinutes = (mins) => {
  const m = Math.round(mins);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

/** End time for an hourly visit, or null if it would run past midnight. */
export const endTimeFor = (startTime, hours) => {
  const start = toMinutes(startTime);
  if (start === null || !Number.isFinite(Number(hours))) return null;
  const end = start + Number(hours) * 60;
  return end > 24 * 60 - 1 ? null : fromMinutes(end);
};

/** Which named slot a window mostly falls in (used for availability matching and labels). */
export const slotOf = (startTime) => {
  const s = toMinutes(startTime);
  if (s === null) return null;
  if (s < 12 * 60) return "morning";
  if (s < 17 * 60) return "afternoon";
  if (s < 21 * 60) return "evening";
  return "night";
};

/** Validates a time window. Returns an error message, or null when it's fine. */
export const validateWindow = (startTime, endTime) => {
  if (!TIME_RE.test(startTime || "")) return "startTime must be a time in HH:MM format";
  if (!TIME_RE.test(endTime || "")) return "endTime must be a time in HH:MM format";
  const s = toMinutes(startTime);
  const e = toMinutes(endTime);
  if (e <= s) return "endTime must be after startTime (bookings can't run past midnight)";
  if (e - s < 30) return "A time slot must be at least 30 minutes long";
  return null;
};

const dayKey = (d) => new Date(d).toISOString().slice(0, 10);
const parseDay = (key) => new Date(`${dayKey(key)}T00:00:00Z`);

/** How a booking repeats: null (single visit), "daily", "weekly" or "monthly". */
export const repeatOf = (b) =>
  b.schedule_type === "recurring" || b.schedule_type === "hourly" ? b.frequency || null : null;

/** True if the booking has a visit on `date` (YYYY-MM-DD or Date). */
export const occursOn = (b, date) => {
  const d = parseDay(date);
  const start = parseDay(b.start_date);
  if (d < start) return false;
  const repeat = repeatOf(b);
  if (!repeat) return d.getTime() === start.getTime();
  if (b.end_date && d > parseDay(b.end_date)) return false;
  if (repeat === "daily") return true;
  if (repeat === "weekly") return d.getUTCDay() === start.getUTCDay();
  if (repeat === "monthly") return d.getUTCDate() === start.getUTCDate();
  return false;
};

/** The booking's daily window in minutes, or null for legacy bookings with no time set. */
export const windowOf = (b) => {
  const start = toMinutes(b.start_time);
  const end = toMinutes(b.end_time) ?? (b.hours ? (start ?? 0) + Number(b.hours) * 60 : null);
  return start === null || end === null ? null : { start, end };
};

export const windowsOverlap = (a, b) => a.start < b.end && b.start < a.end;

/** First date both bookings occur on within the scan window, or null. */
export const firstSharedDate = (a, b) => {
  const from = Math.max(parseDay(a.start_date).getTime(), parseDay(b.start_date).getTime());
  const ends = [a, b].map((x) => (repeatOf(x) ? (x.end_date ? parseDay(x.end_date).getTime() : Infinity) : parseDay(x.start_date).getTime()));
  const to = Math.min(...ends, from + MAX_SCAN_DAYS * DAY_MS);
  for (let t = from; t <= to; t += DAY_MS) {
    const key = new Date(t).toISOString().slice(0, 10);
    if (occursOn(a, key) && occursOn(b, key)) return key;
  }
  return null;
};

/** Returns { date } of the first clash between two bookings, or null if they never clash. */
export const findConflict = (a, b) => {
  const wa = windowOf(a);
  const wb = windowOf(b);
  if (!wa || !wb || !windowsOverlap(wa, wb)) return null;
  const date = firstSharedDate(a, b);
  return date ? { date } : null;
};

/**
 * Checks a worker's stated availability ({ monday: ["morning", ...] } or { monday: true }).
 * Unknown availability (never filled in) is treated as "available".
 */
export const fitsAvailability = (availability, booking) => {
  if (!availability || typeof availability !== "object") return true;
  const values = Object.values(availability);
  if (values.every((v) => v == null || v === false || (Array.isArray(v) && v.length === 0))) return true;
  // Every weekday the booking lands on in its first week must be available (a daily
  // booking covers several weekdays; one-time/weekly/monthly cover one).
  const start = parseDay(booking.start_date).getTime();
  const weekdays = new Set();
  for (let i = 0; i < 7; i++) {
    const key = new Date(start + i * DAY_MS).toISOString().slice(0, 10);
    if (occursOn(booking, key)) weekdays.add(WEEKDAYS[new Date(key).getUTCDay()]);
  }
  const slot = slotOf(booking.start_time);
  return [...weekdays].every((weekday) => {
    const entry = availability[weekday];
    if (entry === true) return true;
    if (!Array.isArray(entry) || entry.length === 0) return false;
    return !slot || entry.map((s) => String(s).toLowerCase()).includes(slot);
  });
};

/** Validates the availability object a worker saves on their profile. */
export const normalizeAvailability = (raw) => {
  if (raw === undefined) return undefined;
  if (raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("availability must be an object");
  const out = {};
  for (const [day, val] of Object.entries(raw)) {
    const d = day.toLowerCase();
    if (!WEEKDAYS.includes(d)) throw new Error(`availability: unknown day "${day}"`);
    if (val === true || val === false) out[d] = val;
    else if (Array.isArray(val)) {
      const slots = [...new Set(val.map((s) => String(s).toLowerCase()))];
      const bad = slots.find((s) => !SLOT_NAMES.includes(s));
      if (bad) throw new Error(`availability: unknown slot "${bad}" (use ${SLOT_NAMES.join(", ")})`);
      out[d] = slots;
    } else throw new Error(`availability for ${d} must be true/false or a list of slots`);
  }
  return out;
};
