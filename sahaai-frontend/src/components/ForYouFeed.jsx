import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, animate, motion, useMotionValue, useTransform } from "framer-motion";
import { Heart, RotateCcw, Sparkles, X } from "lucide-react";
import { api } from "../lib/api";
import { useI18n } from "../i18n";
import { track, trackClick } from "../lib/events";
import WorkerCard from "./WorkerCard";

const SWIPE_DISTANCE = 110; // px dragged before a release counts as a swipe
const SWIPE_SPEED = 600; // or a quick flick

/**
 * "Recommended for you" as a swipe deck: one worker card at a time.
 *   swipe right (or ♥) = interested: saved as a "like", a positive signal for the ranker
 *   swipe left  (or ✕) = not interested: a "dislike", that worker is not recommended again
 * When the deck runs out, the next batch is fetched with fresh=1, so it is re-ranked
 * using the swipes just made and skips workers already swiped.
 */
export default function ForYouFeed({ serviceType, city }) {
  const { t } = useI18n();
  const [feed, setFeed] = useState(null); // { request_id, model, items }
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [flash, setFlash] = useState(null); // "like" | "dislike", shown briefly after a swipe
  const [swipedAny, setSwipedAny] = useState(false);

  const load = useCallback(
    (signal) => {
      setLoading(true);
      const params = { limit: 8, fresh: 1, ...(serviceType ? { serviceType } : {}), ...(city ? { city } : {}) };
      return api
        .get("/ai/feed", { params, signal })
        .then(({ data }) => {
          setFeed(data.data);
          setIndex(0);
        })
        .catch((err) => {
          if (err?.name !== "CanceledError") setFeed({ items: [] });
        })
        .finally(() => setLoading(false));
    },
    [serviceType, city],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  const items = feed?.items ?? [];
  const current = items[index];

  // log an impression for each card as it comes to the top of the deck
  const seen = useRef(new Set());
  useEffect(() => {
    if (!current || !feed?.request_id) return;
    const key = `${feed.request_id}:${current.id}`;
    if (seen.current.has(key)) return;
    seen.current.add(key);
    track({ type: "impression", workerId: current.user_id, source: "feed", position: index, requestId: feed.request_id });
  }, [current, feed?.request_id, index]);

  const decide = (type) => {
    if (!current) return;
    track({ type, workerId: current.user_id, source: "feed", position: index, requestId: feed?.request_id });
    setSwipedAny(true);
    setFlash(type);
    setTimeout(() => setFlash(null), 900);
    const next = index + 1;
    setIndex(next);
    if (next >= items.length) setTimeout(() => load(), 350); // re-ranked with these swipes
  };

  // nothing to recommend at all (first load): no section, as before
  if (feed === null || (!items.length && !swipedAny)) return null;

  return (
    <section className="for-you" aria-label={t("feed.title")}>
      <div className="for-you-head">
        <h2>
          <Sparkles size={17} /> {t("feed.title")}
        </h2>
        <span>{t("feed.swipe_hint")}</span>
      </div>

      <div className="swipe-deck">
        <AnimatePresence>
          {items.slice(index, index + 3).map((w, i) =>
            i === 0 ? (
              <SwipeCard key={`${feed?.request_id}-${w.id}`} worker={w} onDecide={decide} onOpen={() =>
                feed?.request_id && trackClick(w, { source: "feed", position: index, requestId: feed.request_id })
              } />
            ) : (
              <motion.div
                key={`${feed?.request_id}-${w.id}`}
                className="swipe-card swipe-card-behind"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 - i * 0.35, scale: 1 - i * 0.05, y: i * 14 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.25 }}
                style={{ zIndex: 3 - i }}
                aria-hidden="true"
              >
                <WorkerCard worker={w} />
              </motion.div>
            ),
          )}
        </AnimatePresence>

        {!current && (
          <div className="swipe-empty">
            {loading ? (
              <span className="swipe-loading" aria-label={t("feed.loading")} />
            ) : (
              <>
                <p>{t("feed.all_seen")}</p>
                <button type="button" className="btn btn-outline" onClick={() => load()}>
                  <RotateCcw size={15} /> {t("feed.check_again")}
                </button>
              </>
            )}
          </div>
        )}

        <AnimatePresence>
          {flash && (
            <motion.span
              className={`swipe-flash swipe-flash-${flash}`}
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
            >
              {flash === "like" ? <Heart size={14} fill="currentColor" /> : <X size={14} />}
              {flash === "like" ? t("feed.saved") : t("feed.skipped")}
            </motion.span>
          )}
        </AnimatePresence>
      </div>

      {current && (
        <div className="swipe-actions">
          <motion.button
            type="button"
            whileTap={{ scale: 0.88 }}
            className="swipe-btn swipe-btn-no"
            onClick={() => decide("dislike")}
            aria-label={t("feed.not_interested")}
          >
            <X size={24} strokeWidth={2.6} />
          </motion.button>
          <span className="swipe-count">
            {index + 1} / {items.length}
          </span>
          <motion.button
            type="button"
            whileTap={{ scale: 0.88 }}
            className="swipe-btn swipe-btn-yes"
            onClick={() => decide("like")}
            aria-label={t("feed.interested")}
          >
            <Heart size={22} strokeWidth={2.4} />
          </motion.button>
        </div>
      )}
    </section>
  );
}

/** The top card: drag it left/right; tilts and shows a LIKE / NOPE stamp while dragging. */
function SwipeCard({ worker, onDecide, onOpen }) {
  const { t } = useI18n();
  const x = useMotionValue(0);
  const rotate = useTransform(x, [-220, 0, 220], [-14, 0, 14]);
  const likeOpacity = useTransform(x, [30, SWIPE_DISTANCE], [0, 1]);
  const nopeOpacity = useTransform(x, [-SWIPE_DISTANCE, -30], [1, 0]);
  const dragged = useRef(false);
  const [leaving, setLeaving] = useState(0); // -1 left, 1 right

  const fling = (dir) => {
    setLeaving(dir);
    animate(x, dir * 600, { duration: 0.28, ease: "easeIn" }).then(() => onDecide(dir > 0 ? "like" : "dislike"));
  };

  return (
    <motion.div
      className="swipe-card swipe-card-top"
      style={{ x, rotate, zIndex: 5 }}
      drag={leaving ? false : "x"}
      dragSnapToOrigin
      dragElastic={0.9}
      initial={{ opacity: 0, scale: 0.95, y: 10 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, transition: { duration: 0.15 } }}
      onDragStart={() => (dragged.current = true)}
      onDragEnd={(_, info) => {
        if (info.offset.x > SWIPE_DISTANCE || info.velocity.x > SWIPE_SPEED) fling(1);
        else if (info.offset.x < -SWIPE_DISTANCE || info.velocity.x < -SWIPE_SPEED) fling(-1);
        setTimeout(() => (dragged.current = false), 0);
      }}
      // a drag must not also open the profile
      onClickCapture={(e) => {
        if (dragged.current) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      <motion.span className="swipe-stamp swipe-stamp-like" style={{ opacity: likeOpacity }}>
        {t("feed.stamp_like")}
      </motion.span>
      <motion.span className="swipe-stamp swipe-stamp-nope" style={{ opacity: nopeOpacity }}>
        {t("feed.stamp_nope")}
      </motion.span>
      <WorkerCard worker={worker} onOpen={onOpen} />
    </motion.div>
  );
}
