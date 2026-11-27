import { useState } from "react";
import { motion } from "framer-motion";
import { X } from "lucide-react";
import { api, extractErrorMessage } from "../lib/api";
import { useToast } from "../context/ToastContext";
import RatingInput from "./RatingInput";
import { useI18n } from "../i18n";

export const REVIEW_SUBMITTED_EVENT = "sahaai:review-submitted";


export function ModalShell({ title, sub, onClose, children }) {
  const { t } = useI18n();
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
          <h3>{title}</h3>
          <button className="modal-close" onClick={onClose} aria-label={t("common.close")}>
            <X size={18} />
          </button>
        </div>
        {sub && <p className="modal-sub">{sub}</p>}
        {children}
      </motion.div>
    </motion.div>
  );
}

/** Star rating + written feedback for a completed booking. */
export default function ReviewModal({ bookingId, workerName, serviceType, onClose, onSubmitted }) {
  const toast = useToast();
  const { t } = useI18n();
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    if (!rating) {
      toast.error(t("review.pick_first"));
      return;
    }
    setSubmitting(true);
    try {
      await api.post("/reviews", { bookingId, rating, comment: comment.trim() || undefined });
      toast.success(t("review.thanks"));
      window.dispatchEvent(new CustomEvent(REVIEW_SUBMITTED_EVENT, { detail: { bookingId } }));
      onSubmitted?.();
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const who = workerName ? workerName.split(" ")[0] : t("review.your_worker");

  return (
    <ModalShell
      title={t("review.title", { name: who, service: serviceType ? t(`service.${serviceType}`) : t("review.service") })}
      sub={t("review.sub")}
      onClose={onClose}
    >
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, marginBottom: 18 }}>
        <RatingInput value={rating} onChange={setRating} />
        <span style={{ fontSize: 12.5, color: rating ? "var(--marigold)" : "var(--ink-2)", minHeight: 18, fontWeight: 600 }}>
          {rating ? t(`review.hint${rating}`) : t("review.tap_star")}
        </span>
      </div>
      <textarea
        className="textarea"
        placeholder={t("review.placeholder")}
        value={comment}
        maxLength={1000}
        onChange={(e) => setComment(e.target.value)}
      />
      <div className="modal-actions">
        <button className="btn btn-outline" onClick={onClose}>
          {t("review.later")}
        </button>
        <button className="btn btn-primary" disabled={submitting} onClick={submit}>
          {submitting ? t("review.submitting") : t("review.submit")}
        </button>
      </div>
    </ModalShell>
  );
}
