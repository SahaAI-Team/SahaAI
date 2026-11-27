import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, Star, MessageSquareWarning, Repeat, CheckCircle2, Volume2 } from "lucide-react";
import { api, extractErrorMessage } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { useI18n } from "../i18n";
import { canSpeak, speak } from "../lib/speech";
import StatusBadge from "../components/StatusBadge";
import Spinner from "../components/Spinner";
import ReviewModal, { ModalShell, REVIEW_SUBMITTED_EVENT } from "../components/ReviewModal";
import AttendancePanel from "../components/AttendancePanel";
import SalaryPanel from "../components/SalaryPanel";
import { formatDate, formatDateTime, formatTime, rupees } from "../lib/utils";

const WORKER_TRANSITIONS = {
  pending: [
    { status: "accepted", label: "detail.accept", cls: "btn-primary" },
    { status: "rejected", label: "detail.decline", cls: "btn-danger" },
  ],
  accepted: [{ status: "completed", label: "detail.mark_completed", cls: "btn-primary" }],
};

const STATUS_TOAST = {
  accepted: "detail.toast_accepted",
  rejected: "detail.toast_rejected",
  completed: "detail.toast_completed",
  cancelled: "detail.toast_cancelled",
};

export default function BookingDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const { t, speechLang } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();

  const [booking, setBooking] = useState(null);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [complaintOpen, setComplaintOpen] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const { data } = await api.get(`/bookings/${id}`);
      setBooking(data.data);
    } catch (error) {
      toast.error(extractErrorMessage(error));
      navigate("/app/bookings");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // The global review prompt can submit a review for this booking; keep the page in sync
  useEffect(() => {
    const onReviewed = (e) => {
      if (e.detail?.bookingId === id) setBooking((b) => (b ? { ...b, reviewed: true } : b));
    };
    window.addEventListener(REVIEW_SUBMITTED_EVENT, onReviewed);
    return () => window.removeEventListener(REVIEW_SUBMITTED_EVENT, onReviewed);
  }, [id]);

  const setStatus = async (status) => {
    setUpdating(true);
    try {
      const { data } = await api.patch(`/bookings/${id}/status`, { status });
      setBooking(data.data);
      toast.success(t(STATUS_TOAST[status] || "common.saved"));
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setUpdating(false);
    }
  };

  if (loading) {
    return (
      <div className="center-loader">
        <Spinner size={26} />
      </div>
    );
  }
  if (!booking) return null;

  const isWorker = user.role === "worker";
  const counterpartLabel = isWorker ? t("role.household") : t("role.worker");
  // the single-booking API returns both names: show the *other* party's
  const counterpartName = (isWorker ? booking.household_name : booking.worker_name) || "—";
  const workerTransitions = isWorker ? WORKER_TRANSITIONS[booking.status] || [] : [];
  const householdCanCancel = !isWorker && ["pending", "accepted"].includes(booking.status);
  const service = t(`service.${booking.service_type}`);
  const slot =
    booking.start_time && booking.end_time ? `${formatTime(booking.start_time)} – ${formatTime(booking.end_time)}` : null;

  // One sentence a worker can listen to instead of reading the whole card
  const spoken = t("detail.spoken_summary", {
    service,
    name: counterpartName,
    date: formatDate(booking.start_date),
    time: slot ?? "",
    status: t(`status.${booking.status}`),
  });

  return (
    <div>
      <button onClick={() => navigate(-1)} className="btn btn-ghost" style={{ marginBottom: 18 }}>
        <ArrowLeft size={16} /> {t("common.back")}
      </button>

      <div className="detail-grid">
        <motion.div
          className="card detail-card"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
        >
          <div className="detail-card-head">
            <div>
              <h2 style={{ fontSize: 20, fontWeight: 800 }}>{service}</h2>
              <p style={{ fontSize: 13, color: "var(--ink-2)", marginTop: 4 }}>
                {counterpartLabel}: {counterpartName}
              </p>
            </div>
            <div className="row" style={{ gap: 8 }}>
              {canSpeak() && (
                <button className="btn btn-ghost btn-sm" onClick={() => speak(spoken, speechLang)} aria-label={t("common.listen")} title={t("common.listen")}>
                  <Volume2 size={16} />
                </button>
              )}
              <StatusBadge status={booking.status} />
            </div>
          </div>

          <dl className="kv-grid">
            <div>
              <dt>{t("detail.schedule")}</dt>
              <dd>{t(`schedule.${booking.schedule_type}`)}</dd>
            </div>
            {booking.frequency && (
              <div>
                <dt>{t("detail.repeats")}</dt>
                <dd>{t(`freq.${booking.frequency}`)}</dd>
              </div>
            )}
            {slot && (
              <div>
                <dt>{t("detail.time_slot")}</dt>
                <dd style={{ textTransform: "none" }}>
                  {slot}
                  {booking.time_slot && <span className="slot-chip">{t(`slot.${booking.time_slot}`)}</span>}
                </dd>
              </div>
            )}
            {booking.schedule_type === "hourly" && (
              <>
                <div>
                  <dt>{t("detail.visit_length")}</dt>
                  <dd>{t("booking.hours_long", { n: booking.hours })}</dd>
                </div>
                <div>
                  <dt>{t("detail.rate")}</dt>
                  <dd style={{ textTransform: "none" }}>{t("common.per_hour", { amount: rupees(booking.hourly_rate) })}</dd>
                </div>
                <div>
                  <dt>{t("detail.cost_per_visit")}</dt>
                  <dd style={{ textTransform: "none" }}>{rupees(booking.estimated_cost)}</dd>
                </div>
              </>
            )}
            {booking.pay_type && booking.pay_rate != null && (
              <div>
                <dt>{t("salary.title")}</dt>
                <dd style={{ textTransform: "none" }}>
                  {t(`pay.terms_${booking.pay_type}`, { amount: rupees(booking.pay_rate) })}
                  {booking.pay_type === "monthly" && <span className="slot-chip">{t("pay.leaves_chip", { n: booking.paid_leaves ?? 0 })}</span>}
                  {booking.negotiated && (
                    <span className="slot-chip nego-chip">{t("nego.chip", { amount: rupees(booking.listed_pay_rate) })}</span>
                  )}
                </dd>
              </div>
            )}
            {booking.deposit?.amount > 0 && (
              <div>
                <dt>{t("wallet.deposit")}</dt>
                <dd style={{ textTransform: "none" }}>
                  {rupees(booking.deposit.amount)}{" "}
                  <span className="slot-chip">
                    {booking.deposit.status === "held"
                      ? t("wallet.deposit_held_chip")
                      : booking.deposit.applied > 0
                        ? t("wallet.deposit_applied_chip", { amount: rupees(booking.deposit.applied) })
                        : t("wallet.deposit_returned_chip")}
                  </span>
                </dd>
              </div>
            )}
            <div>
              <dt>{t("detail.start_date")}</dt>
              <dd style={{ textTransform: "none" }}>{formatDate(booking.start_date)}</dd>
            </div>
            {booking.end_date && (
              <div>
                <dt>{t("detail.end_date")}</dt>
                <dd style={{ textTransform: "none" }}>{formatDate(booking.end_date)}</dd>
              </div>
            )}
            <div>
              <dt>{t("detail.requested_on")}</dt>
              <dd style={{ textTransform: "none" }}>{formatDateTime(booking.created_at)}</dd>
            </div>
          </dl>

          {booking.notes && (
            <>
              <hr className="divider" style={{ margin: "20px 0" }} />
              <dt style={{ fontSize: 11.5, textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--ink-2)", fontWeight: 600, marginBottom: 6 }}>
                {t("detail.notes")}
              </dt>
              <p style={{ fontSize: 13.5, color: "var(--ink-1)", lineHeight: 1.6 }}>{booking.notes}</p>
            </>
          )}

          <div className="action-row">
            {workerTransitions.map((tr) => (
              <button
                key={tr.status}
                className={`btn ${tr.cls}`}
                disabled={updating}
                onClick={() => setStatus(tr.status)}
              >
                {t(tr.label)}
              </button>
            ))}
            {householdCanCancel && (
              <button className="btn btn-danger" disabled={updating} onClick={() => setStatus("cancelled")}>
                {t("detail.cancel_booking")}
              </button>
            )}
            {!isWorker && booking.status === "completed" && !booking.reviewed && (
              <button className="btn btn-primary" onClick={() => setReviewOpen(true)}>
                <Star size={15} /> {t("detail.leave_review")}
              </button>
            )}
            {!isWorker && booking.status === "completed" && booking.reviewed && (
              <span className="reviewed-chip">
                <CheckCircle2 size={15} /> {t("detail.reviewed")}
              </span>
            )}
            {!isWorker && (
              <button className="btn btn-outline" onClick={() => setComplaintOpen(true)}>
                <MessageSquareWarning size={15} /> {t("detail.file_complaint")}
              </button>
            )}
          </div>
        </motion.div>

        <motion.aside
          className="card detail-card"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, delay: 0.06 }}
        >
          <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 14 }}>{t("detail.guide_title")}</h3>
          <ul style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <GuideRow label={t("status.pending")} body={t("detail.guide_pending")} />
            <GuideRow label={t("status.accepted")} body={t("detail.guide_accepted")} />
            <GuideRow label={t("status.completed")} body={t("detail.guide_completed")} />
            <GuideRow label={t("attendance.title")} body={t("detail.guide_attendance")} />
            <GuideRow label={`${t("status.rejected")} / ${t("status.cancelled")}`} body={t("detail.guide_closed")} />
          </ul>
          {booking.schedule_type === "recurring" && (
            <div className="panel" style={{ marginTop: 18, padding: 12, display: "flex", gap: 10, alignItems: "flex-start" }}>
              <Repeat size={16} style={{ color: "var(--marigold)", flexShrink: 0, marginTop: 1 }} />
              <span style={{ fontSize: 12.5, color: "var(--ink-1)" }}>{t("detail.recurring_note")}</span>
            </div>
          )}
        </motion.aside>
      </div>

      {["accepted", "completed"].includes(booking.status) && (
        <div className="attendance-salary-grid">
          <AttendancePanel booking={booking} role={user.role} />
          <SalaryPanel booking={booking} role={user.role} />
        </div>
      )}
      {booking.status === "pending" && !isWorker && (
        <div style={{ marginTop: 18 }}>
          <SalaryPanel booking={booking} role={user.role} />
        </div>
      )}
      {booking.status === "pending" && isWorker && booking.pay_type && (
        <div className={`panel salary-offer${booking.negotiated ? " salary-offer-nego" : ""}`}>
          <strong>{booking.negotiated ? t("nego.worker_title") : t("salary.offer_title")}</strong>
          <span>
            {t(`pay.terms_${booking.pay_type}`, { amount: rupees(booking.pay_rate) })}
            {booking.pay_type === "monthly" ? ` · ${t("pay.leaves_chip", { n: booking.paid_leaves ?? 0 })}` : ""}
          </span>
          {booking.negotiated && (
            <span className="nego-yours">
              {t("nego.your_price", {
                amount: t(`pay.terms_${booking.pay_type}`, { amount: rupees(booking.listed_pay_rate) }),
              })}
            </span>
          )}
          <small>{booking.negotiated ? t("nego.worker_hint") : t("salary.offer_hint")}</small>
        </div>
      )}
      {booking.status === "pending" && !isWorker && booking.negotiated && (
        <div className="panel salary-offer salary-offer-nego">
          <strong>{t("nego.waiting_title")}</strong>
          <span>{t(`pay.terms_${booking.pay_type}`, { amount: rupees(booking.pay_rate) })}</span>
          <small>{t("nego.waiting_hint", { name: booking.worker_name?.split(" ")[0] ?? "" })}</small>
        </div>
      )}

      <AnimatePresence>
        {reviewOpen && (
          <ReviewModal
            bookingId={booking.id}
            workerName={booking.worker_name}
            serviceType={booking.service_type}
            onClose={() => setReviewOpen(false)}
            onSubmitted={() => {
              setReviewOpen(false);
              setBooking((b) => ({ ...b, reviewed: true }));
            }}
          />
        )}
        {complaintOpen && (
          <ComplaintModal
            bookingId={booking.id}
            workerId={booking.worker_id}
            onClose={() => setComplaintOpen(false)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function GuideRow({ label, body }) {
  return (
    <li style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <span style={{ fontSize: 13, fontWeight: 700 }}>{label}</span>
      <span style={{ fontSize: 12.5, color: "var(--ink-2)", lineHeight: 1.5 }}>{body}</span>
    </li>
  );
}

function ComplaintModal({ bookingId, workerId, onClose }) {
  const toast = useToast();
  const { t } = useI18n();
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    if (!description.trim()) {
      toast.error(t("complaint.describe_first"));
      return;
    }
    setSubmitting(true);
    try {
      await api.post("/complaints", { bookingId, workerId, description: description.trim() });
      toast.success(t("complaint.filed"));
      onClose();
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell title={t("complaint.title")} sub={t("complaint.sub")} onClose={onClose}>
      <textarea
        className="textarea"
        placeholder={t("complaint.placeholder")}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        style={{ minHeight: 120 }}
      />
      <div className="modal-actions">
        <button className="btn btn-outline" onClick={onClose}>
          {t("common.cancel")}
        </button>
        <button className="btn btn-primary" disabled={submitting} onClick={submit}>
          {submitting ? t("complaint.filing") : t("complaint.file")}
        </button>
      </div>
    </ModalShell>
  );
}
