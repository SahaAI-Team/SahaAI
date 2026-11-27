/**
 * Calendar helpers. Days are plain "YYYY-MM-DD" strings and months "YYYY-MM", so nothing
 * shifts with the server's timezone. "Today" is taken in APP_TIMEZONE (default Asia/Kolkata),
 * so a server running in UTC still rolls over to the next working day at Indian midnight.
 */

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const appTimeZone = () => process.env.APP_TIMEZONE || "Asia/Kolkata";

/** Today's date in the app timezone, e.g. "2026-11-26". */
export const todayIn = (timeZone = appTimeZone(), now = new Date()) => {
  try {
    // en-CA formats as YYYY-MM-DD
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
};

export const monthOf = (day) => day.slice(0, 7);

/** "YYYY-MM-DD" of a Date / ISO string / day string (UTC calendar day of stored dates). */
export const dayKey = (v) => (typeof v === "string" && DATE_RE.test(v) ? v : new Date(v).toISOString().slice(0, 10));

export const daysInMonth = (month) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

export const monthStart = (month) => `${month}-01`;
export const monthEnd = (month) => `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;

/** Every day of the month, as "YYYY-MM-DD". */
export const daysOfMonth = (month) =>
  Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);

export const addMonths = (month, delta) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
};

export const isRealDate = (s) =>
  typeof s === "string" && DATE_RE.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
