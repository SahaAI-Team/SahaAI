import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { ChevronLeft, ChevronRight, Radio, RefreshCw, Wallet, ArrowRight } from "lucide-react";
import { api, extractErrorMessage } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { useI18n } from "../i18n";
import { useSalaryLive } from "../lib/live";
import { cx, formatDateTime, getLocale, rupees } from "../lib/utils";
import EmptyState from "../components/EmptyState";
import WalletPanel from "../components/WalletPanel";
import Spinner from "../components/Spinner";
import { isStaleFailedPayment } from "../lib/session";

const shiftMonth = (month, delta) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
};

/**
 * Worker: "Earnings" — what they've earned this month across all bookings, updating live as owners mark attendance.
 * Household: "Salary & payments" — what they owe each worker this month and what they've paid.
 */
export default function Earnings() {
  const { user } = useAuth();
  const { t } = useI18n();
  const toast = useToast();
  const isWorker = user.role === "worker";
  const [month, setMonth] = useState(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (detail) => {
      try {
        const res = await api.get("/salary/summary", { params: month ? { month } : {} });
        setData(res.data.data);
      } catch (error) {
        if (!detail) toast.error(extractErrorMessage(error));
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [month],
  );
  useEffect(() => {
    load();
  }, [load]);
  const isLive = useSalaryLive(load);

  if (loading) {
    return (
      <div className="center-loader">
        <Spinner size={26} />
      </div>
    );
  }
  if (!data) return null;
  const tot = data.totals;
  const label = new Date(`${data.month}-01T00:00:00`).toLocaleDateString(getLocale(), {
    month: "long",
    year: "numeric",
  });

  return (
    <div>
      <div className="page-head earnings-head">
        <div>
          <h1>{isWorker ? t("earn.title_worker") : t("earn.title_owner")}</h1>
          <p>{isWorker ? t("earn.sub_worker") : t("earn.sub_owner")}</p>
        </div>
        <div className="month-nav">
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => setMonth(shiftMonth(data.month, -1))}
            aria-label={t("attendance.prev_month")}
          >
            <ChevronLeft size={16} />
          </button>
          <span>{label}</span>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => setMonth(shiftMonth(data.month, 1))}
            aria-label={t("attendance.next_month")}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>

      <WalletPanel role={user.role} />

      <div className="salary-live" style={{ marginBottom: 14 }}>
        {isLive ? <Radio size={13} className="live-dot" /> : <RefreshCw size={12} />}
        <span>{isLive ? t("salary.live") : t("salary.auto_refresh")}</span>
      </div>

      <motion.div className="earn-totals" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
        <Total label={isWorker ? t("earn.earned_worker") : t("earn.earned_owner")} value={rupees(tot.earned)} accent />
        <Total label={t("salary.projected")} value={rupees(tot.projected)} />
        <Total label={isWorker ? t("salary.paid_worker") : t("salary.paid_owner")} value={rupees(tot.paid)} />
        <Total
          label={isWorker ? t("salary.due_worker") : t("salary.due_owner")}
          value={rupees(tot.balance_due)}
          tone={tot.balance_due > 0 ? "wait" : "good"}
        />
        <Total label={t("earn.days_worked")} value={tot.present_days} />
      </motion.div>

      {data.bookings.length === 0 ? (
        <EmptyState
          icon={Wallet}
          title={t("earn.empty_title")}
          hint={isWorker ? t("earn.empty_worker") : t("earn.empty_owner")}
        />
      ) : (
        <div className="earn-list">
          {data.bookings.map((b) => (
            <Link key={b.booking_id} to={`/app/bookings/${b.booking_id}`} className="card earn-row">
              <div className="earn-row-main">
                <strong>{b.counterpart_name || "—"}</strong>
                <span>
                  {t(`service.${b.service_type}`)} ·{" "}
                  {b.pay_terms
                    ? t(`pay.terms_${b.pay_terms.pay_type}`, { amount: rupees(b.pay_terms.pay_rate) })
                    : t("earn.no_terms")}
                </span>
                <span className="earn-days">
                  {t("earn.days_line", { present: b.days.present, absent: b.days.absent, unmarked: b.days.unmarked })}
                </span>
              </div>
              <div className="earn-row-nums">
                <span>
                  <em>{isWorker ? t("earn.earned_short") : t("earn.owed_short")}</em>
                  <strong>{rupees(b.earned) ?? "—"}</strong>
                </span>
                <span>
                  <em>{t("salary.paid_owner")}</em>
                  <strong>{rupees(b.paid)}</strong>
                </span>
                <span className={cx(b.balance_due > 0 && "earn-due")}>
                  <em>{t("earn.balance_short")}</em>
                  <strong>{rupees(b.balance_due) ?? "—"}</strong>
                </span>
              </div>
              <ArrowRight size={16} className="earn-arrow" />
            </Link>
          ))}
        </div>
      )}

      {data.recent_payments.filter((p) => !isStaleFailedPayment(p)).length > 0 && (
        <div className="card detail-card salary-payments" style={{ marginTop: 18 }}>
          <strong>{t("earn.recent_payments")}</strong>
          <ul>
            {data.recent_payments.filter((p) => !isStaleFailedPayment(p)).map((p) => (
              <li key={p.id}>
                <span className="pay-amount">{rupees(p.amount)}</span>
                <span className="pay-meta">
                  {t(`pay.method_${p.method === "razorpay" ? "online" : p.method}`)}
                  {isWorker && p.worker_net != null
                    ? ` · ${t("wallet.you_got", { amount: rupees(p.worker_net) })}`
                    : ""}{" "}
                  · {formatDateTime(p.paid_at || p.created_at)} ·{" "}
                  {new Date(`${p.month}-01T00:00:00`).toLocaleDateString(getLocale(), {
                    month: "short",
                    year: "numeric",
                  })}
                </span>
                <span className={cx("pay-status", `pay-${p.status}`)}>{t(`pay.status_${p.status}`)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function Total({ label, value, accent, tone }) {
  return (
    <div className={cx("earn-total", accent && "earn-total-accent", tone && `earn-total-${tone}`)}>
      <span>{label}</span>
      <strong>{value ?? "—"}</strong>
    </div>
  );
}
