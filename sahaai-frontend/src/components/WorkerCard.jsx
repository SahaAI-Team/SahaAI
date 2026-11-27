import { motion } from "framer-motion";
import { MapPin, ShieldCheck, Briefcase, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import RatingStars from "./RatingStars";
import { useI18n } from "../i18n";
import { rupees, initials } from "../lib/utils";

/** `reasons` (from the learned feed) are codes like "in_your_city", translated here. */
export default function WorkerCard({ worker, index = 0, onOpen }) {
  const { t } = useI18n();
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay: Math.min(index, 8) * 0.04 }}
    >
      <Link to={`/app/workers/${worker.id}`} className="worker-card" onClick={onOpen}>
        <div className="worker-card-top">
          <div className="worker-avatar">{initials(worker.full_name || "Worker")}</div>
          <div className="worker-card-heading">
            <h3>{worker.full_name || t("worker.unnamed")}</h3>
            <span className="worker-service">{t(`service.${worker.service_type}`)}</span>
          </div>
          {worker.is_verified && (
            <span className="verified-chip" title={t("worker.verified_title")}>
              <ShieldCheck size={14} strokeWidth={2.2} />
            </span>
          )}
        </div>

        {worker.reasons?.length > 0 && (
          <div className="reason-chips">
            {worker.reasons.map((r) => (
              <span key={r} className={`reason-chip ${r === "new_on_sahaai" ? "reason-chip-new" : ""}`}>
                {r === "new_on_sahaai" ? <Sparkles size={11} /> : null}
                {t(`reason.${r}`)}
              </span>
            ))}
          </div>
        )}

        <p className="worker-bio">{worker.bio || t("worker.no_bio")}</p>

        <div className="worker-meta">
          <span>
            <Briefcase size={13} strokeWidth={2} /> {t("worker.years_exp", { n: worker.experience_years || 0 })}
          </span>
          {worker.city && (
            <span>
              <MapPin size={13} strokeWidth={2} /> {worker.city}
            </span>
          )}
        </div>

        <div className="worker-card-foot">
          <RatingStars value={worker.avg_rating || 0} size={13} />
          <span className="worker-rate">
            {rupees(worker.hourly_rate) ? t("common.per_hour", { amount: rupees(worker.hourly_rate) }) : t("worker.rate_on_request")}
          </span>
        </div>
      </Link>
    </motion.div>
  );
}
