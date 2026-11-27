import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence } from "framer-motion";
import {
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Banknote,
  Wallet,
  Pencil,
  Radio,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { api, extractErrorMessage } from "../lib/api";
import { useToast } from "../context/ToastContext";
import { useI18n } from "../i18n";
import { cx, formatDateTime, getLocale, rupees } from "../lib/utils";
import { notifySalaryChanged, useSalaryLive } from "../lib/live";
import { payWithRazorpay } from "../lib/razorpay";
import { ModalShell } from "./ReviewModal";
import PayTermsFields, { payTypesFor, suggestPay } from "./PayTermsFields";
import Spinner from "./Spinner";
import { notifyWalletChanged, useWallet } from "./WalletPanel";
import { isStaleFailedPayment } from "../lib/session";

const shiftMonth = (month, delta) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
};
const monthLabel = (month) =>
  new Date(`${month}-01T00:00:00`).toLocaleDateString(getLocale(), { month: "long", year: "numeric" });
const timeLabel = (d) => d.toLocaleTimeString(getLocale(), { hour: "numeric", minute: "2-digit" });

/**
 * Salary for one booking, month by month, calculated live from attendance.
 * Both sides see the same figure; the household can pay it (Razorpay or cash).
 */
export default function SalaryPanel({ booking, role, workerHourlyRate }) {
  const { t } = useI18n();
  const toast = useToast();
  const isOwner = role === "household";

  const [month, setMonth] = useState(null); // null = current month (server decides)
  const [salary, setSalary] = useState(null);
  const [payments, setPayments] = useState([]);
  const [config, setConfig] = useState(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [flash, setFlash] = useState(false);
  const [modal, setModal] = useState(null); // "terms" | "cash"
  const [paying, setPaying] = useState(false);
  const { wallet } = useWallet(isOwner);

  const load = useCallback(
    async (detail) => {
      try {
        const [s, p] = await Promise.all([
          api.get(`/bookings/${booking.id}/salary`, { params: month ? { month } : {} }),
          api.get(`/payments/booking/${booking.id}`),
        ]);
        setSalary((prev) => {
          if (prev && detail?.reason && detail.reason !== "poll" && prev.earned !== s.data.data.earned) {
            setFlash(true);
            setTimeout(() => setFlash(false), 1400);
          }
          return s.data.data;
        });
        setPayments(p.data.data);
        setUpdatedAt(new Date());
      } catch (error) {
        if (!detail) toast.error(extractErrorMessage(error));
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [booking.id, month],
  );

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (isOwner)
      api
        .get("/payments/config")
        .then(({ data }) => setConfig(data.data))
        .catch(() => setConfig(null));
  }, [isOwner]);

  const isLive = useSalaryLive(load, { bookingId: booking.id });

  const monthPayments = useMemo(
    () => payments.filter((p) => (!salary || p.month === salary.month) && !isStaleFailedPayment(p)),
    [payments, salary],
  );

  if (loading) {
    return (
      <div className="card detail-card center-loader" style={{ minHeight: 120 }}>
        <Spinner size={22} />
      </div>
    );
  }
  if (!salary) return null;

  const terms = salary.pay_terms;
  const d = salary.days;
  const pct = salary.projected ? Math.min(100, Math.round((salary.earned / salary.projected) * 100)) : 0;
  const due = salary.balance_due ?? 0;
  const canPayOnline = isOwner && config?.razorpay?.enabled && due >= 1;
  const canPayCash = isOwner && terms && ["accepted", "completed"].includes(salary.booking_status);
  const { first, last } = salary.months ?? {};

  const walletPay = Math.min(wallet?.balance ?? 0, due);
  const payWallet = async () => {
    setPaying(true);
    try {
      const { data } = await api.post("/payments/wallet", {
        bookingId: booking.id,
        month: salary.month,
        amount: walletPay,
      });
      toast.success(t("wallet.paid_from_wallet", { amount: rupees(data.data.amount) }));
      notifySalaryChanged(booking.id, salary.month);
      notifyWalletChanged();
      load({ reason: "payment" });
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setPaying(false);
    }
  };

  const pay = async () => {
    setPaying(true);
    try {
      const payment = await payWithRazorpay({
        bookingId: booking.id,
        month: salary.month,
        labels: { closed: t("pay.closed") },
      });
      toast.success(t("pay.success", { amount: rupees(payment.amount) }));
      notifySalaryChanged(booking.id, salary.month);
      load({ reason: "payment" });
    } catch (error) {
      if (!error.dismissed) toast.error(extractErrorMessage(error));
      load({ reason: "payment" });
    } finally {
      setPaying(false);
    }
  };

  return (
    <div className="card detail-card salary-card">
      <div className="attendance-head">
        <div>
          <h3 className="attendance-title">
            <Wallet size={17} /> {t("salary.title")}
          </h3>
          <p className="attendance-sub">{isOwner ? t("salary.sub_owner") : t("salary.sub_worker")}</p>
        </div>
        <div className="month-nav">
          <button
            className="btn btn-ghost btn-sm"
            disabled={first && salary.month <= first}
            onClick={() => setMonth(shiftMonth(salary.month, -1))}
            aria-label={t("attendance.prev_month")}
          >
            <ChevronLeft size={16} />
          </button>
          <span>{monthLabel(salary.month)}</span>
          <button
            className="btn btn-ghost btn-sm"
            disabled={last && salary.month >= last}
            onClick={() => setMonth(shiftMonth(salary.month, 1))}
            aria-label={t("attendance.next_month")}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <div className="salary-live" title={isLive ? t("salary.live_hint") : t("salary.poll_hint")}>
        {isLive ? <Radio size={13} className="live-dot" /> : <RefreshCw size={12} />}
        <span>{isLive ? t("salary.live") : t("salary.auto_refresh")}</span>
        {updatedAt && (
          <span className="salary-updated">· {t("salary.updated_at", { time: timeLabel(updatedAt) })}</span>
        )}
        {salary.final && <span className="slot-chip">{t("salary.month_closed")}</span>}
      </div>

      {!terms ? (
        <div className="panel salary-empty">
          <p>{isOwner ? t("salary.no_terms_owner") : t("salary.no_terms_worker")}</p>
          {isOwner && salary.can_edit_terms && (
            <button className="btn btn-primary btn-sm" onClick={() => setModal("terms")}>
              {t("salary.set_salary")}
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="salary-terms">
            <span>{t(`pay.terms_${terms.pay_type}`, { amount: rupees(terms.pay_rate) })}</span>
            {terms.pay_type === "monthly" && (
              <span className="slot-chip">{t("pay.leaves_chip", { n: terms.paid_leaves })}</span>
            )}
            {isOwner && salary.can_edit_terms && (
              <button className="btn btn-ghost btn-sm" onClick={() => setModal("terms")}>
                <Pencil size={13} /> {t("salary.edit")}
              </button>
            )}
          </div>

          <div className={cx("salary-hero", flash && "salary-flash")}>
            <div>
              <span className="salary-hero-label">
                {isOwner ? t("salary.earned_owner") : t("salary.earned_worker")}
              </span>
              <strong className="salary-hero-amount">{rupees(salary.earned)}</strong>
              <span className="salary-hero-sub">
                {t("salary.as_of", {
                  date: new Date(`${salary.as_of}T00:00:00`).toLocaleDateString(getLocale(), {
                    day: "numeric",
                    month: "short",
                  }),
                })}
              </span>
            </div>
            <div className="salary-hero-side">
              <span>{t("salary.projected")}</span>
              <strong>{rupees(salary.projected)}</strong>
            </div>
          </div>
          <div className="salary-progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <i style={{ width: `${pct}%` }} />
          </div>

          <div className="att-summary">
            <Stat label={t("attendance.present")} value={d.present} tone="good" />
            {terms.pay_type === "monthly" && <Stat label={t("salary.paid_leave")} value={d.paid_leaves_used} />}
            <Stat
              label={terms.pay_type === "monthly" ? t("salary.unpaid_absent") : t("attendance.absent")}
              value={terms.pay_type === "monthly" ? d.deducted_absences : d.absent}
              tone="bad"
            />
            <Stat label={t("salary.not_marked")} value={d.unmarked} tone="wait" />
            {salary.hours_worked != null && <Stat label={t("attendance.hours")} value={salary.hours_worked} />}
          </div>

          <dl className="salary-lines">
            {salary.per_day_value != null && (
              <div>
                <dt>{t("salary.per_day")}</dt>
                <dd>{rupees(salary.per_day_value)}</dd>
              </div>
            )}
            {salary.deductions > 0 && (
              <div>
                <dt>{t("salary.deductions")}</dt>
                <dd className="neg">− {rupees(salary.deductions)}</dd>
              </div>
            )}
            <div>
              <dt>{isOwner ? t("salary.paid_owner") : t("salary.paid_worker")}</dt>
              <dd>{rupees(salary.paid)}</dd>
            </div>
            <div className="salary-due">
              <dt>{isOwner ? t("salary.due_owner") : t("salary.due_worker")}</dt>
              <dd>{rupees(salary.balance_due)}</dd>
            </div>
            {salary.advance > 0 && (
              <div>
                <dt>{t("salary.advance")}</dt>
                <dd>{rupees(salary.advance)}</dd>
              </div>
            )}
          </dl>
          {d.unmarked > 0 && (
            <p className="field-hint">
              {isOwner
                ? t("salary.unmarked_hint_owner", { n: d.unmarked })
                : t("salary.unmarked_hint_worker", { n: d.unmarked })}
            </p>
          )}

          <DayStrip daily={salary.daily} />

          {isOwner && (
            <div className="action-row salary-actions">
              {isOwner && due >= 1 && walletPay >= 1 && (
                <button className="btn btn-primary" disabled={paying} onClick={payWallet}>
                  <Wallet size={15} /> {t("wallet.pay_from_wallet", { amount: rupees(walletPay) })}
                </button>
              )}
              {canPayOnline && (
                <button className="btn btn-primary" disabled={paying} onClick={pay}>
                  <CreditCard size={15} /> {paying ? t("pay.opening") : t("pay.pay_online", { amount: rupees(due) })}
                </button>
              )}
              {canPayCash && (
                <button className="btn btn-outline" onClick={() => setModal("cash")}>
                  <Banknote size={15} /> {t("pay.record_cash")}
                </button>
              )}
              {config?.razorpay?.enabled && config.razorpay.test_mode && (
                <span className="pay-test-chip">
                  <ShieldCheck size={13} /> {t("pay.test_mode")}
                </span>
              )}
              {config && !config.razorpay?.enabled && due >= 1 && (
                <span className="field-hint">{t("pay.online_off")}</span>
              )}
            </div>
          )}
        </>
      )}

      {monthPayments.length > 0 && (
        <div className="salary-payments">
          <strong>{t("pay.history")}</strong>
          <ul>
            {monthPayments.map((p) => (
              <li key={p.id}>
                <span className="pay-amount">{rupees(p.amount)}</span>
                <span className="pay-meta">
                  {p.method === "razorpay" && p.instrument
                    ? t("pay.method_online_via", { via: p.instrument.toUpperCase() })
                    : t(`pay.method_${p.method === "razorpay" ? "online" : p.method}`)}
                  {!isOwner && p.worker_net != null
                    ? ` · ${t("wallet.you_got", { amount: rupees(p.worker_net) })}`
                    : ""}
                  {" · "}
                  {formatDateTime(p.paid_at || p.created_at)}
                  {p.note ? ` · “${p.note}”` : ""}
                  {p.failure_reason && p.status === "failed" ? ` · ${p.failure_reason}` : ""}
                </span>
                <span className={cx("pay-status", `pay-${p.status}`)}>{t(`pay.status_${p.status}`)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <AnimatePresence>
        {modal === "terms" && (
          <TermsModal
            booking={booking}
            current={terms}
            workerHourlyRate={workerHourlyRate}
            onClose={() => setModal(null)}
            onSaved={() => {
              setModal(null);
              load({ reason: "terms" });
            }}
          />
        )}
        {modal === "cash" && (
          <CashModal
            booking={booking}
            month={salary.month}
            due={due}
            onClose={() => setModal(null)}
            onSaved={() => {
              setModal(null);
              notifySalaryChanged(booking.id, salary.month);
              load({ reason: "payment" });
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

/** One bar per scheduled day: green = paid day, red = unpaid absence, amber = not marked yet. */
function DayStrip({ daily }) {
  const { t } = useI18n();
  const days = (daily || []).filter((x) => x.state !== "off");
  if (!days.length) return null;
  const max = Math.max(...days.map((x) => x.amount || 0), 1);
  return (
    <div className="salary-strip" aria-label={t("salary.daily_title")}>
      {days.map((x) => (
        <span
          key={x.date}
          className={cx("salary-bar", `sb-${x.state}`)}
          style={{ height: `${x.amount ? 18 + (x.amount / max) * 26 : 10}px` }}
          title={`${new Date(`${x.date}T00:00:00`).toLocaleDateString(getLocale(), { day: "numeric", month: "short" })} — ${t(`salary.state_${x.state}`)}${x.amount ? ` · ${rupees(x.amount)}` : ""}`}
        />
      ))}
    </div>
  );
}

function TermsModal({ booking, current, workerHourlyRate, onClose, onSaved }) {
  const { t } = useI18n();
  const toast = useToast();
  const repeats = booking.schedule_type === "recurring" || Boolean(booking.frequency);
  const types = payTypesFor(booking.schedule_type, repeats);
  const suggestion = suggestPay({
    scheduleType: booking.schedule_type,
    frequency: booking.frequency,
    hours: booking.hours,
    startTime: booking.start_time,
    endTime: booking.end_time,
    hourlyRate: booking.hourly_rate ?? workerHourlyRate,
  });
  const [value, setValue] = useState({
    payType: current?.pay_type && types.includes(current.pay_type) ? current.pay_type : types[0],
    payRate: current?.pay_rate ?? "",
    paidLeaves: current?.paid_leaves ?? 2,
  });
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const fallback =
      value.payType === "monthly"
        ? suggestion.monthly
        : value.payType === "hourly"
          ? suggestion.hourly
          : suggestion.perVisit;
    const payRate = value.payRate === "" ? fallback : Number(value.payRate);
    if (!payRate) {
      toast.error(t("pay.enter_amount"));
      return;
    }
    setBusy(true);
    try {
      await api.patch(`/bookings/${booking.id}/pay-terms`, {
        payType: value.payType,
        payRate,
        paidLeaves: Number(value.paidLeaves || 0),
      });
      toast.success(t("salary.terms_saved"));
      onSaved();
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title={t("salary.set_salary")} sub={t("salary.terms_sub")} onClose={onClose}>
      <PayTermsFields value={value} onChange={setValue} types={types} suggestion={suggestion} />
      <div className="modal-actions">
        <button className="btn btn-outline" onClick={onClose}>
          {t("common.cancel")}
        </button>
        <button className="btn btn-primary" disabled={busy} onClick={save}>
          {busy ? t("common.saving") : t("salary.save_terms")}
        </button>
      </div>
    </ModalShell>
  );
}

function CashModal({ booking, month, due, onClose, onSaved }) {
  const { t } = useI18n();
  const toast = useToast();
  const [amount, setAmount] = useState(due >= 1 ? String(Math.round(due)) : "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    try {
      await api.post("/payments/cash", {
        bookingId: booking.id,
        month,
        amount: Number(amount),
        note: note.trim() || undefined,
      });
      toast.success(t("pay.cash_saved"));
      onSaved();
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title={t("pay.record_cash")} sub={t("pay.cash_sub", { month: monthLabel(month) })} onClose={onClose}>
      <div className="field">
        <label className="field-label">{t("pay.amount")}</label>
        <div className="input-prefix">
          <span>₹</span>
          <input
            type="number"
            className="input"
            min="1"
            step="1"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
      </div>
      <div className="field">
        <label className="field-label">
          {t("attendance.note")}{" "}
          <span style={{ color: "var(--ink-2)", fontWeight: 400 }}>({t("common.optional")})</span>
        </label>
        <input
          className="input"
          maxLength={300}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t("pay.cash_note_placeholder")}
        />
      </div>
      <div className="modal-actions">
        <button className="btn btn-outline" onClick={onClose}>
          {t("common.cancel")}
        </button>
        <button className="btn btn-primary" disabled={busy || !(Number(amount) >= 1)} onClick={save}>
          {busy ? t("common.saving") : t("pay.save_cash")}
        </button>
      </div>
    </ModalShell>
  );
}
