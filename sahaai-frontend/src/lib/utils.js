export function cx(...parts) {
  return parts.filter(Boolean).join(" ");
}

export function initials(name = "") {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
}

// Set by the i18n provider so dates/numbers follow the chosen language (en-IN / hi-IN / mr-IN)
let currentLocale = "en-IN";
export function setLocale(locale) {
  currentLocale = locale || "en-IN";
}
export const getLocale = () => currentLocale;

export function formatDate(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(currentLocale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatDateTime(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(currentLocale, {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function rupees(value) {
  if (value === null || value === undefined || value === "") return null;
  return `₹${Number(value).toLocaleString(currentLocale)}`;
}

export function toInputDate(value) {
  const d = value ? new Date(value) : new Date();
  const offset = d.getTimezoneOffset();
  const local = new Date(d.getTime() - offset * 60 * 1000);
  return local.toISOString().slice(0, 10);
}

/** "09:00" -> "9:00 AM" (or the locale's own format) */
export function formatTime(hhmm) {
  if (!/^\d{2}:\d{2}$/.test(hhmm || "")) return hhmm || "—";
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(currentLocale, { hour: "numeric", minute: "2-digit" });
}

/** Minutes between two "HH:MM" times (end - start). */
export function minutesBetween(start, end) {
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return toMin(end) - toMin(start);
}
