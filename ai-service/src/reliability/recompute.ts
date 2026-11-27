import type { Redis } from "ioredis";
import { RELIABILITY_CHANNEL, type ReliabilityRecomputeEvent } from "../infra/events.js";
import type { Logger } from "../infra/logger.js";
import { ReviewAnalysisModel, ReviewModel, WorkerProfileModel } from "../models/index.js";

/** Score on a 0-100 scale: 60% star rating, 40% absence of severe negative feedback. */
export const RELIABILITY_WEIGHTS = { rating: 0.6, conduct: 0.4 } as const;

export const computeReliability = (o: { avgRating: number; negativeSeverities: number[] }): number => {
  const rating = Math.min(5, Math.max(0, o.avgRating)) / 5;
  // Worst-case-aware: blend the mean with the max so one serious incident is not averaged away.
  const s = o.negativeSeverities;
  const mean = s.length ? s.reduce((a, b) => a + b, 0) / s.length : 0;
  const penalty = s.length ? 0.5 * mean + 0.5 * Math.max(...s) : 0;
  const conduct = 1 - Math.min(1, penalty);
  return Math.round(100 * (RELIABILITY_WEIGHTS.rating * rating + RELIABILITY_WEIGHTS.conduct * conduct));
};

export const recomputeForWorker = async (workerId: string) => {
  const profile = await WorkerProfileModel.findOne({ user_id: workerId });
  if (!profile) return null;
  // Reviews the fraud model flagged as likely fake count for nothing (neither boost nor attack).
  const fake = new Set(
    (await ReviewAnalysisModel.find({ worker_id: workerId, source: "review", suspected_fake: true }).select("source_id")).map(
      (r) => r.source_id,
    ),
  );
  const ratings = (await ReviewModel.find({ worker_id: workerId }).select("rating").lean())
    .filter((r) => !fake.has(String(r._id)))
    .map((r) => Number(r.rating))
    .filter(Number.isFinite);
  const trustedAvg = ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : (profile.avg_rating ?? 0);
  const negatives = await ReviewAnalysisModel.find({
    worker_id: workerId,
    sentiment: "negative",
    suspected_fake: { $ne: true },
  }).select("severity");
  const score = computeReliability({
    avgRating: fake.size ? trustedAvg : (profile.avg_rating ?? trustedAvg),
    negativeSeverities: negatives.map((n) => n.severity),
  });
  profile.reliability_score = score;
  await profile.save();
  return score;
};

/** Event-driven: reacts to reliability.recompute events, no polling. Needs its own connection. */
export const startReliabilityConsumer = async (subscriber: Redis, log: Logger) => {
  await subscriber.subscribe(RELIABILITY_CHANNEL);
  subscriber.on("message", (_channel, message) => {
    void (async () => {
      try {
        const evt = JSON.parse(message) as ReliabilityRecomputeEvent;
        const score = await recomputeForWorker(evt.workerId);
        log.info("reliability recomputed", { workerId: evt.workerId, score });
      } catch (err) {
        log.error("reliability recompute failed", { err: String(err) });
      }
    })();
  });
};
