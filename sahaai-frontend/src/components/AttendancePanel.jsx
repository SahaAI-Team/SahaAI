import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { CalendarCheck, ChevronLeft, ChevronRight, Clock, Hourglass } from "lucide-react";
import { api, extractErrorMessage } from "../lib/api";
import { useToast } from "../context/ToastContext";
import { cx, getLocale, rupees } from "../lib/utils";
import { useI18n } from "../i18n";
import { ModalShell } from "./ReviewModal";
import { notifySalaryChanged } from "../lib/live";
import Spinner from "./Spinner";

// Monday-first short weekday names in the current language (1 Jan 2024 was a Monday)
const weekdayNames = () =>
  Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(getLocale(), { weekday: "short" }));
const pad = (n) => String(n).padStart(2, "0");
const toKey = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;
const isoDay = (v) => (v ? new Date(v).toISOString().slice(0, 10) : null);

function stateOf(record) {
  if (!record) return "none";
  if (record.request_status === "requested") return "requested";
  return record.status; // present | absent | unmarked
}

const STATE_KEY = {
  present: "attendance.present",
  absent: "attendance.absent",
  requested: "attendance.awaiting_owner",
  unmarked: "attendance.not_marked",
  none: "attendance.not_marked",
};

/**
 * Monthly attendance calendar for one booking.
 *  - The owner (household) marks days present/absent and answers worker requests.
 *  - The worker can't mark anything; if the owner wasn't there they add a note
 *    and request attendance for that day.
 */
export default function AttendancePanel({ booking, role }) {
  const toast = useToast();
  const { t } = useI18n();
  const isOwner = role === "household";

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return { y: now.getFullYear(), m: now.getMonth() };
  });

  const load = useCallback(async () => {
    try {
      const res = await api.get(`/bookings/${booking.id}/attendance`);
      setData(res.data.data);
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booking.id]);

  useEffect(() => {
    load();
  }, [load]);

  const byDate = useMemo(() => Object.fromEntries((data?.records || []).map((r) => [r.date, r])), [data]);
  const requests = useMemo(
    () => (data?.records || []).filter((r) => r.request_status === "requested").sort((a, b) => (a.date < b.date ? 1 : -1)),
    [data],
  );

  if (loading) {
    return (
      <div className="center-loader" style={{ minHeight: 120 }}>
        <Spinner size={22} />
      </div>
    );
  }
  if (!data) return null;

  const { today, summary } = data;
  const start = isoDay(booking.start_date);
  const end = booking.end_date ? isoDay(booking.end_date) : null;
  const canTrack = (key) => key >= start && key <= today && (!end || key <= end);

  const firstWeekday = (new Date(cursor.y, cursor.m, 1).getDay() + 6) % 7; // Monday-first
  const daysInMonth = new Date(cursor.y, cursor.m + 1, 0).getDate();
  const cells = [...Array(firstWeekday).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  const monthLabel = new Date(cursor.y, cursor.m, 1).toLocaleDateString(getLocale(), { month: "long", year: "numeric" });
  const shiftMonth = (delta) =>
    setCursor(({ y, m }) => {
      const d = new Date(y, m + delta, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });

  return (
    <div className="card detail-card attendance-card">
      <div className="attendance-head">
        <div>
          <h3 className="attendance-title">
            <CalendarCheck size={17} /> {t("attendance.title")}
          </h3>
          <p className="attendance-sub">{isOwner ? t("attendance.sub_owner") : t("attendance.sub_worker")}</p>
        </div>
        <div className="month-nav">
          <button className="btn btn-ghost btn-sm" onClick={() => shiftMonth(-1)} aria-label={t("attendance.prev_month")}>
            <ChevronLeft size={16} />
          </button>
          <span>{monthLabel}</span>
          <button className="btn btn-ghost btn-sm" onClick={() => shiftMonth(1)} aria-label={t("attendance.next_month")}>
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div className="att-summary">
        <Stat label={t("attendance.present")} value={summary.present_days} tone="good" />
        <Stat label={t("attendance.absent")} value={summary.absent_days} tone="bad" />
        <Stat label={t("attendance.awaiting")} value={summary.pending_requests} tone="wait" />
        {summary.total_hours !== null && <Stat label={t("attendance.hours")} value={summary.total_hours} />}
        {summary.amount_due !== null && <Stat label={t("attendance.amount_due")} value={rupees(summary.amount_due)} tone="accent" />}
      </div>

      {isOwner && requests.length > 0 && (
        <div className="att-requests">
          <strong>
            <Hourglass size={14} /> {t("attendance.requests_from_worker", { n: requests.length })}
          </strong>
          <ul>
            {requests.map((r) => (
              <li key={r.date}>
                <button type="button" onClick={() => setSelected(r.date)}>
                  <span>{new Date(`${r.date}T00:00:00`).toLocaleDateString(getLocale(), { day: "numeric", month: "short" })}</span>
                  <em>“{r.worker_note}”</em>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="att-grid" role="grid" aria-label={`${t("attendance.title")} — ${monthLabel}`}>
        {weekdayNames().map((d) => (
          <div key={d} className="att-weekday">
            {d}
          </div>
        ))}
        {cells.map((day, i) => {
          if (day === null) return <div key={`pad-${i}`} />;
          const key = toKey(cursor.y, cursor.m, day);
          const st = stateOf(byDate[key]);
          const enabled = canTrack(key);
          return (
            <button
              type="button"
              key={key}
              disabled={!enabled}
              onClick={() => setSelected(key)}
              className={cx("att-day", `att-${st}`, key === today && "att-today")}
              title={`${key} — ${t(STATE_KEY[st])}`}
            >
              <span>{day}</span>
              {st !== "none" && st !== "unmarked" && <i className="att-dot" />}
            </button>
          );
        })}
      </div>

      <div className="att-legend">
        <span><i className="att-dot att-present-dot" /> {t("attendance.present")}</span>
        <span><i className="att-dot att-absent-dot" /> {t("attendance.absent")}</span>
        <span><i className="att-dot att-requested-dot" /> {t("attendance.awaiting_owner")}</span>
      </div>

      <AnimatePresence>
        {selected && (
          <DayModal
            key={selected}
            date={selected}
            record={byDate[selected]}
            booking={booking}
            isOwner={isOwner}
            onClose={() => setSelected(null)}
            onDone={() => {
              notifySalaryChanged(booking.id, selected.slice(0, 7)); // salary panel updates instantly
              setSelected(null);
              load();
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function Stat({ label, value, tone }) {
  return (
    <div className={cx("att-stat", tone && `att-stat-${tone}`)}>
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

function DayModal({ date, record, booking, isOwner, onClose, onDone }) {
  const toast = useToast();
  const { t } = useI18n();
  const st = stateOf(record);
  const isHourly = Boolean(booking.hours);
  const [hours, setHours] = useState(record?.hours ?? booking.hours ?? "");
  const [note, setNote] = useState(isOwner ? record?.owner_note || "" : t("attendance.default_note"));
  const [busy, setBusy] = useState(false);

  const pretty = new Date(`${date}T00:00:00`).toLocaleDateString(getLocale(), {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  const run = async (fn, okMessage) => {
    setBusy(true);
    try {
      await fn();
      toast.success(okMessage);
      onDone();
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const mark = (status) =>
    run(
      () =>
        api.put(`/bookings/${booking.id}/attendance`, {
          date,
          status,
          hours: status === "present" && isHourly && hours !== "" ? Number(hours) : undefined,
          note: note.trim() || undefined,
        }),
      status === "present" ? t("attendance.toast_present") : t("attendance.toast_absent"),
    );

  const respond = (decision) =>
    run(
      () =>
        api.patch(`/bookings/${booking.id}/attendance/${date}/request`, {
          decision,
          hours: decision === "approve" && isHourly && hours !== "" ? Number(hours) : undefined,
        }),
      decision === "approve" ? t("attendance.toast_approved") : t("attendance.toast_rejected"),
    );

  const request = () =>
    run(() => api.post(`/bookings/${booking.id}/attendance/request`, { date, note }), t("attendance.toast_requested"));

  const hoursField = isHourly && (
    <div className="field">
      <label className="field-label">{t("attendance.hours_worked")}</label>
      <input
        type="number"
        className="input"
        min="0"
        max="24"
        step="0.5"
        value={hours}
        onChange={(e) => setHours(e.target.value)}
      />
    </div>
  );

  return (
    <ModalShell title={pretty} sub={`${t("attendance.status")}: ${t(STATE_KEY[st])}`} onClose={onClose}>
      {record?.worker_note && (
        <div className="att-note">
          <span>{t("attendance.worker_note")}</span>
          <p>“{record.worker_note}”</p>
        </div>
      )}
      {record?.owner_note && st !== "requested" && (
        <div className="att-note">
          <span>{t("attendance.owner_note")}</span>
          <p>“{record.owner_note}”</p>
        </div>
      )}

      {isOwner && st === "requested" && (
        <>
          {hoursField}
          <div className="modal-actions">
            <button className="btn btn-danger" disabled={busy} onClick={() => respond("reject")}>
              {t("attendance.reject")}
            </button>
            <button className="btn btn-primary" disabled={busy} onClick={() => respond("approve")}>
              {t("attendance.approve")}
            </button>
          </div>
        </>
      )}

      {isOwner && st !== "requested" && (
        <>
          {hoursField}
          <div className="field">
            <label className="field-label">
              {t("attendance.note")} <span style={{ color: "var(--ink-2)", fontWeight: 400 }}>({t("common.optional")})</span>
            </label>
            <input className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
          </div>
          <div className="modal-actions">
            <button className="btn btn-danger" disabled={busy} onClick={() => mark("absent")}>
              {t("attendance.mark_absent")}
            </button>
            <button className="btn btn-primary" disabled={busy} onClick={() => mark("present")}>
              {t("attendance.mark_present")}
            </button>
          </div>
        </>
      )}

      {!isOwner && st === "present" && (
        <p className="att-info">{t("attendance.info_confirmed")}</p>
      )}
      {!isOwner && st === "requested" && (
        <p className="att-info">
          <Clock size={14} /> {t("attendance.info_waiting")}
        </p>
      )}
      {!isOwner && st !== "present" && st !== "requested" && (
        <>
          <p className="att-info">
            {st === "absent" ? t("attendance.info_marked_absent") : t("attendance.info_cant_mark")}
          </p>
          <div className="field">
            <label className="field-label">{t("attendance.note_for_owner")}</label>
            <textarea
              className="textarea"
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t("attendance.note_placeholder")}
              style={{ minHeight: 80 }}
            />
          </div>
          <div className="modal-actions">
            <button className="btn btn-outline" onClick={onClose}>
              {t("common.cancel")}
            </button>
            <button className="btn btn-primary" disabled={busy || !note.trim()} onClick={request}>
              {busy ? t("common.sending") : t("attendance.request")}
            </button>
          </div>
        </>
      )}
    </ModalShell>
  );
}
