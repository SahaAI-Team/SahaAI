import { useI18n } from "../i18n";
import { rupees } from "../lib/utils";

const hoursBetween = (start, end) => {
  if (!/^\d{2}:\d{2}$/.test(start || "") || !/^\d{2}:\d{2}$/.test(end || "")) return null;
  const m = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const d = m(end) - m(start);
  return d > 0 ? d / 60 : null;
};

/** Same rule as the server (src/utils/salary.js suggestPayTerms). */
export function suggestPay({ scheduleType, frequency, hours, startTime, endTime, hourlyRate }) {
  const rate = hourlyRate != null && hourlyRate !== "" ? Number(hourlyRate) : null;
  if (rate == null) return { perVisit: null, monthly: null, hourly: null };
  const len = scheduleType === "hourly" ? Number(hours) || null : hoursBetween(startTime, endTime);
  const perVisit = len ? Math.round(rate * len) : null;
  const visits = { daily: 30, weekly: 4, monthly: 1 }[frequency];
  return {
    hourly: rate,
    perVisit,
    monthly: perVisit && visits ? Math.round((perVisit * visits) / 100) * 100 : null,
  };
}

/** Which pay types make sense for a schedule. */
export const payTypesFor = (scheduleType, repeats) =>
  scheduleType === "hourly" ? (repeats ? ["hourly", "monthly"] : ["hourly"]) : scheduleType === "recurring" ? ["per_visit", "monthly"] : ["per_visit"];

/**
 * Controlled fields for salary terms: { payType, payRate, paidLeaves }.
 * `suggestion` comes from suggestPay(); used as placeholder and for the "use suggested" hint.
 */
export default function PayTermsFields({ value, onChange, types, suggestion }) {
  const { t } = useI18n();
  const set = (patch) => onChange({ ...value, ...patch });
  const suggested =
    value.payType === "monthly" ? suggestion?.monthly : value.payType === "hourly" ? suggestion?.hourly : suggestion?.perVisit;

  return (
    <div className="pay-terms">
      {types.length > 1 && (
        <div className="chip-select">
          {types.map((type) => (
            <button
              type="button"
              key={type}
              className={`chip-option ${value.payType === type ? "chip-option-active" : ""}`}
              onClick={() => set({ payType: type, payRate: "", touched: false })}
            >
              {t(`pay.type_${type}`)}
            </button>
          ))}
        </div>
      )}
      <div className="form-grid">
        <div className="field">
          <label className="field-label">{t(`pay.rate_label_${value.payType}`)}</label>
          <div className="input-prefix">
            <span>₹</span>
            <input
              type="number"
              className="input"
              min="1"
              step="1"
              inputMode="numeric"
              placeholder={suggested ? String(suggested) : ""}
              value={value.payRate}
              onChange={(e) => set({ payRate: e.target.value, touched: true })}
            />
          </div>
        </div>
        {value.payType === "monthly" && (
          <div className="field">
            <label className="field-label">{t("pay.paid_leaves")}</label>
            <input
              type="number"
              className="input"
              min="0"
              max="10"
              step="1"
              value={value.paidLeaves}
              onChange={(e) => set({ paidLeaves: e.target.value })}
            />
          </div>
        )}
      </div>
      <span className="field-hint">
        {suggested ? t("pay.suggested", { amount: rupees(suggested) }) + " " : ""}
        {t(`pay.explain_${value.payType}`)}
      </span>
    </div>
  );
}
