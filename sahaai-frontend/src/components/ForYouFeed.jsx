import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Sparkles } from "lucide-react";
import { api } from "../lib/api";
import { useI18n } from "../i18n";
import { trackClick, trackImpressions } from "../lib/events";
import WorkerCard from "./WorkerCard";

/**
 * "Recommended for you": the AI service's learned ranker (GBDT over content,
 * collaborative-filtering and context features, with slots reserved for new workers).
 * Shown cards are logged as impressions and opened cards as clicks — that is the
 * training data for the next version of the model.
 */
export default function ForYouFeed({ serviceType, city }) {
  const { t } = useI18n();
  const [feed, setFeed] = useState(null);
  const logged = useRef(null);

  useEffect(() => {
    let cancelled = false;
    const params = { limit: 8, ...(serviceType ? { serviceType } : {}), ...(city ? { city } : {}) };
    api
      .get("/ai/feed", { params })
      .then(({ data }) => !cancelled && setFeed(data.data))
      .catch(() => !cancelled && setFeed({ items: [] }));
    return () => {
      cancelled = true;
    };
  }, [serviceType, city]);

  useEffect(() => {
    if (!feed?.items?.length || logged.current === feed.request_id) return;
    logged.current = feed.request_id;
    if (feed.request_id) trackImpressions(feed.items, { source: "feed", requestId: feed.request_id });
  }, [feed]);

  if (!feed?.items?.length) return null;

  return (
    <section className="for-you" aria-label={t("feed.title")}>
      <div className="for-you-head">
        <h2>
          <Sparkles size={17} /> {t("feed.title")}
        </h2>
        <span>{feed.model === "gbdt" ? t("feed.sub_learned") : t("feed.sub_fallback")}</span>
      </div>
      <motion.div className="for-you-row" layout>
        {feed.items.map((w, i) => (
          <div className="for-you-item" key={w.id}>
            <WorkerCard
              worker={w}
              index={i}
              onOpen={() => feed.request_id && trackClick(w, { source: "feed", position: i, requestId: feed.request_id })}
            />
          </div>
        ))}
      </motion.div>
    </section>
  );
}
