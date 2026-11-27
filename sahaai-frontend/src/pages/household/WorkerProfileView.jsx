import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  MapPin,
  Briefcase,
  ShieldCheck,
  X,
  Phone,
  Mail,
  Clock,
  AlertTriangle,
  CalendarDays,
  Wallet,
  Lock,
} from "lucide-react";
import { api, extractErrorMessage, SLOT_PRESETS, WEEKDAYS } from "../../lib/api";
import { useToast } from "../../context/ToastContext";
import { useI18n } from "../../i18n";
import RatingStars from "../../components/RatingStars";
import Spinner from "../../components/Spinner";
import { payTypesFor, suggestPay } from "../../components/PayTermsFields";
import NegotiablePay, { listedFor, offeredFor } from "../../components/NegotiablePay";
import { notifyWalletChanged } from "../../components/WalletPanel";
import { topUpWallet } from "../../lib/razorpay";
import { cx, formatTime, initials, minutesBetween, rupees, toInputDate, formatDate } from "../../lib/utils";

const SLOTS = Object.keys(SLOT_PRESETS);
const weekdayOf = (ymd) => WEEKDAYS[(new Date(`${ymd}T00:00:00`).getDay() + 6) % 7];
const slotOfTime = (hhmm) => {
  const h = Number(hhmm?.slice(0, 2));
  return h < 12 ? "morning" : h < 17 ? "afternoon" : h < 21 ? "evening" : "night";
};
const addHours = (hhmm, hours) => {
  const mins = Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5)) + Math.round(Number(hours) * 60);
  if (mins >= 24 * 60) return null;
  return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
};
const overlaps = (a1, a2, b1, b2) => a1 < b2 && b1 < a2;

export default function WorkerProfileView() {
  const { id } = useParams();
  const toast = useToast();
  const { t } = useI18n();
  const navigate = useNavigate();

  const [worker, setWorker] = useState(null);
  const [reviews, setReviews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [bookOpen, setBookOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        // The URL id is the worker *profile* id; reviews are keyed by the worker's user id.
        const workerRes = await api.get(`/workers/${id}`);
        const reviewsRes = await api.get(`/reviews/worker/${workerRes.data.data.user_id}`);
        if (!cancelled) {
          setWorker(workerRes.data.data);
          setReviews(reviewsRes.data.data);
        }
      } catch (error) {
        toast.error(extractErrorMessage(error));
        navigate("/app/browse");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (loading) {
    return (
      <div className="center-loader">
        <Spinner size={26} />
      </div>
    );
  }
  if (!worker) return null;

  const availDays = WEEKDAYS.filter((d) => {
    const v = worker.availability?.[d];
    return v === true || (Array.isArray(v) && v.length);
  });

  return (
    <div>
      <button onClick={() => navigate(-1)} className="btn btn-ghost" style={{ marginBottom: 18 }}>
        <ArrowLeft size={16} /> {t("common.back")}
      </button>

      <div className="detail-grid">
        <motion.div className="card detail-card" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
          <div className="detail-card-head">
            <div className="row" style={{ gap: 14 }}>
              <div className="worker-avatar" style={{ width: 54, height: 54, fontSize: 18 }}>
                {initials(worker.full_name || "Worker")}
              </div>
              <div>
                <h2 style={{ fontSize: 20, fontWeight: 800 }}>{worker.full_name}</h2>
                <span className="worker-service">{t(`service.${worker.service_type}`)}</span>
              </div>
            </div>
            {worker.is_verified && (
              <span className="badge badge-accepted">
                <ShieldCheck size={13} /> {t("common.verified")}
              </span>
            )}
          </div>

          <div className="row" style={{ gap: 18, marginBottom: 18, flexWrap: "wrap" }}>
            <RatingStars value={worker.avg_rating || 0} size={15} />
            <span className="row" style={{ gap: 6, fontSize: 13, color: "var(--ink-1)" }}>
              <Briefcase size={14} /> {t("worker.years_exp", { n: worker.experience_years || 0 })}
            </span>
            {worker.city && (
              <span className="row" style={{ gap: 6, fontSize: 13, color: "var(--ink-1)" }}>
                <MapPin size={14} /> {worker.city}
                {worker.area ? `, ${worker.area}` : ""}
              </span>
            )}
          </div>

          <p style={{ fontSize: 14, color: "var(--ink-1)", lineHeight: 1.65, marginBottom: 18 }}>
            {worker.bio || t("worker.no_bio")}
          </p>

          {worker.skills?.length > 0 && (
            <div className="chip-select" style={{ marginBottom: 22 }}>
              {worker.skills.map((s) => (
                <span key={s} className="skill-tag">
                  {s}
                </span>
              ))}
            </div>
          )}

          {availDays.length > 0 && (
            <div className="avail-summary">
              <h3>
                <CalendarDays size={15} /> {t("profile.availability")}
              </h3>
              <ul>
                {availDays.map((d) => {
                  const v = worker.availability[d];
                  const slots = v === true ? SLOTS : v;
                  return (
                    <li key={d}>
                      <strong>{t(`day.${d}`)}</strong>
                      <span>{slots.map((s) => t(`slot.${s}`)).join(", ")}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <hr className="divider" style={{ margin: "4px 0 22px" }} />

          <h3 style={{ fontSize: 15, fontWeight: 700, marginBottom: 14 }}>
            {t("worker.reviews")} {reviews.length > 0 && `(${reviews.length})`}
          </h3>
          {reviews.length === 0 ? (
            <p style={{ fontSize: 13, color: "var(--ink-2)" }}>{t("worker.no_reviews")}</p>
          ) : (
            <div>
              {reviews.map((r) => (
                <div key={r.id} className="review-item">
                  <div className="review-item-head">
                    <RatingStars value={r.rating} size={13} showValue={false} />
                    <span style={{ fontSize: 11.5, color: "var(--ink-2)" }}>{formatDate(r.created_at)}</span>
                  </div>
                  {r.comment && <p>{r.comment}</p>}
                </div>
              ))}
            </div>
          )}
        </motion.div>

        <motion.aside
          className="card detail-card"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.06 }}
        >
          <div style={{ marginBottom: 18 }}>
            <span
              style={{
                fontSize: 11.5,
                textTransform: "uppercase",
                letterSpacing: "0.04em",
                color: "var(--ink-2)",
                fontWeight: 600,
              }}
            >
              {t("detail.rate")}
            </span>
            <div style={{ fontSize: 26, fontWeight: 800, marginTop: 4 }}>
              {rupees(worker.hourly_rate)
                ? t("common.per_hour", { amount: rupees(worker.hourly_rate) })
                : t("worker.rate_on_request")}
            </div>
          </div>

          <button className="btn btn-primary btn-block" onClick={() => setBookOpen(true)}>
            {t("book.button", { name: worker.full_name?.split(" ")[0] ?? "" })}
          </button>

          {(worker.email || worker.phone) && (
            <div style={{ marginTop: 20, display: "flex", flexDirection: "column", gap: 10 }}>
              {worker.email && (
                <span className="row" style={{ gap: 8, fontSize: 12.5, color: "var(--ink-2)" }}>
                  <Mail size={14} /> {worker.email}
                </span>
              )}
              {worker.phone && (
                <span className="row" style={{ gap: 8, fontSize: 12.5, color: "var(--ink-2)" }}>
                  <Phone size={14} /> {worker.phone}
                </span>
              )}
            </div>
          )}
        </motion.aside>
      </div>

      <AnimatePresence>
        {bookOpen && (
          <BookModal worker={worker} onClose={() => setBookOpen(false)} onBooked={() => navigate("/app/bookings")} />
        )}
      </AnimatePresence>
    </div>
  );
}

function BookModal({ worker, onClose, onBooked }) {
  const toast = useToast();
  const { t } = useI18n();
  const [form, setForm] = useState({
    scheduleType: "one_time",
    frequency: "weekly",
    hours: "2",
    slot: "morning", // preset or "custom"
    startTime: SLOT_PRESETS.morning.start,
    endTime: SLOT_PRESETS.morning.end,
    hourlyRepeat: "",
    startDate: toInputDate(),
    endDate: "",
    notes: "",
  });
  const [busy, setBusy] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  // Salary: the worker's own price (hourly rate × visit length), unless the household negotiates
  const [pay, setPay] = useState({ payType: "per_visit", paidLeaves: 2, negotiating: false, offer: "" });

  const update = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const pickSlot = (slot) =>
    setForm((f) =>
      slot === "custom"
        ? { ...f, slot }
        : { ...f, slot, startTime: SLOT_PRESETS[slot].start, endTime: SLOT_PRESETS[slot].end },
    );

  const hourlyAvailable = worker.hourly_rate != null;
  const isHourly = form.scheduleType === "hourly";
  const estimate = isHourly && hourlyAvailable ? Number(form.hours || 0) * Number(worker.hourly_rate) : null;
  const endTime = isHourly ? addHours(form.startTime, form.hours || 0) : form.endTime;

  const repeats = form.scheduleType === "recurring" || (isHourly && Boolean(form.hourlyRepeat));
  const payTypes = payTypesFor(form.scheduleType, repeats);
  const paySuggestion = suggestPay({
    scheduleType: form.scheduleType,
    frequency: form.scheduleType === "recurring" ? form.frequency : form.hourlyRepeat,
    hours: form.hours,
    startTime: form.startTime,
    endTime,
    hourlyRate: worker.hourly_rate,
  });
  // keep the pay type valid when the schedule changes
  useEffect(() => {
    if (!payTypes.includes(pay.payType)) setPay((p) => ({ ...p, payType: payTypes[0], offer: "", negotiating: false }));
  }, [payTypes.join(","), pay.payType]); // eslint-disable-line react-hooks/exhaustive-deps
  const listedRate = listedFor(paySuggestion, pay.payType);
  const offeredRate = offeredFor(pay, listedRate);
  const negotiated = listedRate == null ? Boolean(offeredRate) : offeredRate !== listedRate;
  const firstName = worker.full_name?.split(" ")[0] ?? "";

  // The worker's taken slots on the chosen start date (no household details are exposed)
  useEffect(() => {
    let cancelled = false;
    api
      .get(`/bookings/worker/${worker.user_id}/busy`, { params: { date: form.startDate } })
      .then(({ data }) => !cancelled && setBusy(data.data.busy))
      .catch(() => !cancelled && setBusy([]));
    return () => {
      cancelled = true;
    };
  }, [worker.user_id, form.startDate]);

  const problems = useMemo(() => {
    const out = [];
    if (!endTime) out.push(t("book.err_midnight"));
    else if (minutesBetween(form.startTime, endTime) < 30) out.push(t("book.err_short"));
    if (endTime && busy.some((b) => b.confirmed && overlaps(form.startTime, endTime, b.start_time, b.end_time))) {
      out.push(t("book.err_clash"));
    }
    const av = worker.availability || {};
    const stated = Object.values(av).some((v) => v === true || (Array.isArray(v) && v.length));
    const day = av[weekdayOf(form.startDate)];
    if (stated && !(day === true || (Array.isArray(day) && day.includes(slotOfTime(form.startTime))))) {
      out.push(t("book.err_availability"));
    }
    return out;
  }, [busy, endTime, form.startDate, form.startTime, t, worker.availability]);

  const bookingBody = () => ({
    workerId: worker.user_id,
    serviceType: worker.service_type,
    scheduleType: form.scheduleType,
    frequency:
      form.scheduleType === "recurring"
        ? form.frequency
        : isHourly && form.hourlyRepeat
          ? form.hourlyRepeat
          : undefined,
    hours: isHourly ? Number(form.hours) : undefined,
    startTime: form.startTime,
    endTime: isHourly ? undefined : form.endTime,
    startDate: form.startDate,
    endDate: form.endDate || undefined,
    notes: form.notes || undefined,
    ...(offeredRate
      ? {
          payType: pay.payType,
          payRate: offeredRate,
          paidLeaves: pay.payType === "monthly" ? Number(pay.paidLeaves || 0) : 0,
        }
      : {}),
    source: "profile",
  });

  // Booking deposit: refreshed as the schedule / salary change
  const [quote, setQuote] = useState(null);
  const quoteKey = JSON.stringify(bookingBody());
  useEffect(() => {
    let cancelled = false;
    const id = setTimeout(() => {
      api
        .post("/wallet/deposit-quote", JSON.parse(quoteKey))
        .then(({ data }) => !cancelled && setQuote(data.data))
        .catch(() => !cancelled && setQuote(null));
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [quoteKey]);
  const shortfall = quote?.shortfall ?? 0;

  const submit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (shortfall > 0) {
        // add exactly what's missing for the deposit, then send the request
        await topUpWallet({ amount: shortfall, labels: { closed: t("pay.closed") } });
        toast.success(t("wallet.added", { amount: rupees(shortfall) }));
        notifyWalletChanged();
      }
      await api.post("/bookings", bookingBody());
      toast.success(
        negotiated
          ? t("nego.sent", { name: firstName, amount: rupees(offeredRate) })
          : quote?.amount > 0
            ? t("wallet.booked_with_deposit", { amount: rupees(quote.amount) })
            : t("book.sent"),
      );
      notifyWalletChanged();
      onBooked();
    } catch (error) {
      if (!error.dismissed) toast.error(extractErrorMessage(error));
      api
        .post("/wallet/deposit-quote", bookingBody())
        .then(({ data }) => setQuote(data.data))
        .catch(() => {});
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <motion.div
      className="modal-backdrop"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={onClose}
    >
      <motion.div
        className="modal-card"
        initial={{ opacity: 0, scale: 0.94, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96 }}
        transition={{ type: "spring", stiffness: 420, damping: 34 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <h3>{t("book.button", { name: worker.full_name?.split(" ")[0] ?? "" })}</h3>
          <button className="modal-close" onClick={onClose} aria-label={t("common.close")}>
            <X size={18} />
          </button>
        </div>
        <p className="modal-sub">
          {t(`service.${worker.service_type}`)} · {t("book.sub")}
        </p>

        <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div className="chip-select">
            {["one_time", "recurring", "hourly"].map((v) => (
              <button
                type="button"
                key={v}
                disabled={v === "hourly" && !hourlyAvailable}
                title={v === "hourly" && !hourlyAvailable ? t("book.no_hourly") : undefined}
                className={`chip-option ${form.scheduleType === v ? "chip-option-active" : ""}`}
                onClick={() => setForm((f) => ({ ...f, scheduleType: v }))}
              >
                {t(`schedule.${v}`)}
              </button>
            ))}
          </div>

          {form.scheduleType === "recurring" && (
            <div className="field">
              <label className="field-label">{t("book.frequency")}</label>
              <select className="select" value={form.frequency} onChange={update("frequency")}>
                <option value="daily">{t("freq.daily")}</option>
                <option value="weekly">{t("freq.weekly")}</option>
                <option value="monthly">{t("freq.monthly")}</option>
              </select>
            </div>
          )}

          <div className="form-grid">
            <div className="field">
              <label className="field-label">{t("detail.start_date")}</label>
              <input type="date" className="input" required value={form.startDate} onChange={update("startDate")} />
            </div>
            <div className="field">
              <label className="field-label">
                {t("detail.end_date")}{" "}
                <span style={{ color: "var(--ink-2)", fontWeight: 400 }}>({t("common.optional")})</span>
              </label>
              <input type="date" className="input" value={form.endDate} onChange={update("endDate")} />
            </div>
          </div>

          <div className="field">
            <label className="field-label">
              <Clock size={13} style={{ verticalAlign: "-2px" }} /> {t("detail.time_slot")}
            </label>
            {isHourly ? (
              <div className="form-grid">
                <div className="field">
                  <label className="field-label">{t("book.start_time")}</label>
                  <input type="time" className="input" required value={form.startTime} onChange={update("startTime")} />
                </div>
                <div className="field">
                  <label className="field-label">{t("book.hours_per_visit")}</label>
                  <input
                    type="number"
                    className="input"
                    min="0.5"
                    max="12"
                    step="0.5"
                    required
                    value={form.hours}
                    onChange={update("hours")}
                  />
                </div>
              </div>
            ) : (
              <>
                <div className="chip-select">
                  {[...SLOTS, "custom"].map((s) => (
                    <button
                      type="button"
                      key={s}
                      className={cx("chip-option", form.slot === s && "chip-option-active")}
                      onClick={() => pickSlot(s)}
                    >
                      {t(`slot.${s}`)}
                      {s !== "custom" && (
                        <small className="chip-sub">
                          {formatTime(SLOT_PRESETS[s].start)}–{formatTime(SLOT_PRESETS[s].end)}
                        </small>
                      )}
                    </button>
                  ))}
                </div>
                {form.slot === "custom" && (
                  <div className="form-grid" style={{ marginTop: 10 }}>
                    <div className="field">
                      <label className="field-label">{t("book.start_time")}</label>
                      <input
                        type="time"
                        className="input"
                        required
                        value={form.startTime}
                        onChange={update("startTime")}
                      />
                    </div>
                    <div className="field">
                      <label className="field-label">{t("book.end_time")}</label>
                      <input type="time" className="input" required value={form.endTime} onChange={update("endTime")} />
                    </div>
                  </div>
                )}
              </>
            )}
            {endTime && (
              <span className="field-hint">
                {t("book.visit_from_to", { from: formatTime(form.startTime), to: formatTime(endTime) })}
              </span>
            )}
          </div>

          {busy.length > 0 && (
            <div className="busy-list">
              <strong>{t("book.busy_title", { date: formatDate(form.startDate) })}</strong>
              <ul>
                {busy.map((b) => (
                  <li key={`${b.start_time}-${b.end_time}`} className={b.confirmed ? "busy-confirmed" : "busy-pending"}>
                    {formatTime(b.start_time)}–{formatTime(b.end_time)}
                    <span>{b.confirmed ? t("book.busy_confirmed") : t("book.busy_pending")}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {isHourly && (
            <>
              <div className="field">
                <label className="field-label">{t("book.repeat")}</label>
                <select className="select" value={form.hourlyRepeat} onChange={update("hourlyRepeat")}>
                  <option value="">{t("book.just_this_day")}</option>
                  <option value="daily">{t("freq.daily")}</option>
                  <option value="weekly">{t("freq.weekly")}</option>
                </select>
              </div>
              <div className="panel hourly-estimate">
                <span>
                  {t("common.per_hour", { amount: rupees(worker.hourly_rate) })} × {form.hours || 0}h
                </span>
                <strong>{t("book.per_visit", { amount: rupees(estimate) })}</strong>
              </div>
            </>
          )}

          <div className="field">
            <label className="field-label">
              <Wallet size={13} style={{ verticalAlign: "-2px" }} /> {t("pay.offer_title")}
            </label>
            <NegotiablePay value={pay} onChange={setPay} types={payTypes} suggestion={paySuggestion} workerName={firstName} />
          </div>

          {problems.length > 0 && (
            <div className="form-banner form-banner-warn">
              <AlertTriangle size={16} />
              <span>{problems.join(" ")}</span>
            </div>
          )}

          <div className="field">
            <label className="field-label">
              {t("detail.notes")}{" "}
              <span style={{ color: "var(--ink-2)", fontWeight: 400 }}>({t("common.optional")})</span>
            </label>
            <textarea
              className="textarea"
              placeholder={t("book.notes_placeholder")}
              value={form.notes}
              onChange={update("notes")}
            />
          </div>

          {quote?.amount > 0 && (
            <div className={cx("deposit-box", shortfall > 0 && "deposit-box-short")}>
              <div className="deposit-box-row">
                <span>
                  <Lock size={13} style={{ verticalAlign: "-2px" }} />{" "}
                  {t("wallet.deposit_needed", { pct: quote.percent })}
                </span>
                <strong>{rupees(quote.amount)}</strong>
              </div>
              <div className="deposit-box-row">
                <span>{t("wallet.your_wallet")}</span>
                <strong>{rupees(quote.available)}</strong>
              </div>
              <small>{t("wallet.deposit_form_hint")}</small>
            </div>
          )}

          <div className="modal-actions">
            <button type="button" className="btn btn-outline" onClick={onClose}>
              {t("common.cancel")}
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting || !endTime || !offeredRate}>
              {submitting
                ? t("common.sending")
                : shortfall > 0
                  ? t("wallet.add_and_book", { amount: rupees(shortfall) })
                  : negotiated
                    ? t("nego.send_offer")
                    : t("book.send")}
            </button>
          </div>
        </form>
      </motion.div>
    </motion.div>
  );
}
