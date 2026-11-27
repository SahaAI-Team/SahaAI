import { motion } from "framer-motion";
import { Link } from "react-router-dom";
import { Calendar, Clock, Repeat, Star, ChevronRight, Handshake } from "lucide-react";
import StatusBadge from "./StatusBadge";
import { useI18n } from "../i18n";
import { formatDate, formatTime, rupees } from "../lib/utils";

/** `viewer` is "household" or "worker": decides which name is shown and the review hint. */
export default function BookingCard({ booking, index = 0, viewer = "household" }) {
  const { t } = useI18n();
  const counterpartName = booking.worker_name || booking.household_name || "—";
  const counterpartLabel = viewer === "worker" ? t("role.household") : t("role.worker");

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, delay: Math.min(index, 8) * 0.03 }}
    >
      <Link to={`/app/bookings/${booking.id}`} className="booking-row">
        <div className="booking-row-main">
          <div className="booking-row-title">
            <strong>{t(`service.${booking.service_type}`)}</strong>
            <StatusBadge status={booking.status} />
          </div>
          <p className="booking-row-sub">
            {counterpartLabel}: {counterpartName}
          </p>
        </div>

        <div className="booking-row-meta">
          <span>
            <Calendar size={13} strokeWidth={2} /> {formatDate(booking.start_date)}
          </span>
          {booking.start_time && booking.end_time && (
            <span>
              <Clock size={13} strokeWidth={2} /> {formatTime(booking.start_time)}–{formatTime(booking.end_time)}
            </span>
          )}
          {booking.frequency && (
            <span>
              <Repeat size={13} strokeWidth={2} /> {t(`freq.${booking.frequency}`)}
            </span>
          )}
          {booking.schedule_type === "hourly" && (
            <span>
              <Clock size={13} strokeWidth={2} /> {t("booking.hours_short", { n: booking.hours })}
            </span>
          )}
          {booking.status === "pending" && booking.negotiated && (
            <span style={{ color: "var(--marigold)" }}>
              <Handshake size={13} strokeWidth={2} /> {t("nego.list_chip", { amount: rupees(booking.pay_rate) })}
            </span>
          )}
          {booking.status === "completed" && booking.reviewed === false && viewer === "household" && (
            <span style={{ color: "var(--marigold)" }}>
              <Star size={13} strokeWidth={2} /> {t("booking.review_pending")}
            </span>
          )}
        </div>

        <ChevronRight size={18} className="booking-row-arrow" strokeWidth={2} />
      </Link>
    </motion.div>
  );
}
