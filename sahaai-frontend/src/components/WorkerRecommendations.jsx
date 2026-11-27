import { motion } from "framer-motion";
import { Briefcase, MapPin, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import RatingStars from "./RatingStars";
import { useI18n } from "../i18n";
import { initials, rupees } from "../lib/utils";

/**
 * Compact worker cards shown inside the assistant when it searches for workers.
 * `workers` come straight from the AI service's search result (same shape as WorkerCard).
 */
export default function WorkerRecommendations({ workers, onOpen }) {
  const { t } = useI18n();
  if (!workers?.length) return null;

  return (
    <div className="reco" role="list" aria-label={t("chat.matches", { n: workers.length })}>
      <div className="reco-count">{t("chat.matches", { n: workers.length })}</div>
      {workers.map((w, i) => (
        <motion.div
          key={w.id}
          role="listitem"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, delay: Math.min(i, 6) * 0.05 }}
        >
          <Link to={`/app/workers/${w.id}`} className="reco-card" onClick={onOpen}>
            <div className="worker-avatar reco-avatar">{initials(w.full_name || "Worker")}</div>
            <div className="reco-main">
              <div className="reco-name">
                <strong>{w.full_name || t("worker.unnamed")}</strong>
                {w.is_verified && (
                  <span className="verified-chip reco-verified" title={t("worker.verified_title")}>
                    <ShieldCheck size={13} strokeWidth={2.2} />
                  </span>
                )}
              </div>
              <span className="reco-sub">
                {t(`service.${w.service_type}`)}
                {w.area || w.city ? (
                  <>
                    {" · "}
                    <MapPin size={11} strokeWidth={2} /> {[w.area, w.city].filter(Boolean).join(", ")}
                  </>
                ) : null}
              </span>
              {w.skills?.length > 0 && (
                <div className="reco-skills">
                  {w.skills.slice(0, 3).map((s) => (
                    <span key={s}>{s}</span>
                  ))}
                </div>
              )}
              <div className="reco-foot">
                <RatingStars value={w.avg_rating || 0} size={12} />
                <span className="reco-meta">
                  <Briefcase size={11} strokeWidth={2} /> {t("worker.years_short", { n: w.experience_years || 0 })}
                </span>
                <span className="worker-rate">
                  {rupees(w.hourly_rate) ? t("common.per_hour", { amount: rupees(w.hourly_rate) }) : t("worker.rate_on_request")}
                </span>
              </div>
            </div>
          </Link>
        </motion.div>
      ))}
    </div>
  );
}
