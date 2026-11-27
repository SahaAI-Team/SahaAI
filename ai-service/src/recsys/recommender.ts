import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import type { Logger } from "../infra/logger.js";
import { silentLogger } from "../infra/logger.js";
import type { ModelStore } from "../ml/modelStore.js";
import { gbdtContributions, gbdtProba, type GbdtSpec } from "../ml/runtime.js";
import { BookingModel, ComplaintModel, InteractionModel, ReviewModel, WorkerProfileModel } from "../models/index.js";
import { userLookup } from "../rag/mongoVectorStore.js";
import type { WorkerCardData } from "../chat/tools.js";
import { RECO_FEATURES, recoFeatures, withExploration, type Cooc, type HouseholdCtx, type WorkerView } from "./features.js";

const DAY = 86_400_000;
/** Interaction types that mean "the household liked this worker". */
// "like" = swiped right on a feed card; "dislike" (swiped left) counts as negative below
const POSITIVE = new Set(["click", "like", "book", "booking_accepted", "complete"]);
/** At most this many cards of one service type when the feed isn't filtered. */
const MAX_PER_SERVICE = 4;

/** Why a worker was recommended: codes the app translates (en/hi/mr). */
export type ReasonCode =
  | "matches_your_needs"
  | "in_your_city"
  | "fits_your_budget"
  | "highly_rated"
  | "reliable"
  | "similar_to_ones_you_liked"
  | "liked_by_similar_households"
  | "booked_before"
  | "popular"
  | "new_on_sahaai";

const REASON_OF: Partial<Record<(typeof RECO_FEATURES)[number], ReasonCode>> = {
  service_affinity: "matches_your_needs",
  city_match: "in_your_city",
  price_fit: "fits_your_budget",
  rating: "highly_rated",
  reliability: "reliable",
  review_count_log: "highly_rated",
  taste_similarity: "similar_to_ones_you_liked",
  cf_score: "liked_by_similar_households",
  booked_before: "booked_before",
  popularity_log: "popular",
  ctr_prior: "popular",
};

export interface FeedItem extends WorkerCardData {
  score: number;
  reasons: ReasonCode[];
  is_new: boolean;
}
export interface Feed {
  request_id: string;
  model: "gbdt" | "heuristic";
  items: FeedItem[];
}

interface WorkerRow {
  view: WorkerView;
  card: WorkerCardData;
}
interface Global {
  workers: WorkerRow[];
  cooc: Cooc;
  posCount: Record<string, number>;
  builtAt: number;
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** Used when no model file is exported yet: a sensible hand-weighted score. */
export const heuristicScore = (x: number[]) => {
  const f = (n: (typeof RECO_FEATURES)[number]) => x[RECO_FEATURES.indexOf(n)]!;
  return (
    0.25 * f("service_affinity") +
    0.15 * f("city_match") +
    0.1 * f("price_fit") +
    0.15 * f("rating") +
    0.15 * f("reliability") +
    0.1 * f("taste_similarity") +
    0.05 * Math.min(1, f("cf_score")) +
    0.05 * f("booked_before")
  );
};

/** Greedy pass that keeps at most `cap` per service type (only when the feed isn't filtered). */
export const diversify = <T extends { service_type: string }>(items: T[], limit: number, cap = MAX_PER_SERVICE) => {
  const count: Record<string, number> = {};
  const out: T[] = [];
  const rest: T[] = [];
  for (const it of items) {
    if ((count[it.service_type] ?? 0) < cap) {
      count[it.service_type] = (count[it.service_type] ?? 0) + 1;
      out.push(it);
    } else rest.push(it);
    if (out.length === limit) return out;
  }
  return [...out, ...rest].slice(0, limit);
};

/**
 * Learned "Recommended for you" feed.
 *   candidates -> 14 features (content + collaborative + context) -> GBDT P(book)
 *   -> exploration slots for new workers -> service diversity -> reason codes.
 * Platform-wide statistics (co-occurrence, popularity, CTR) are cached for `ttlMs`;
 * the household's own history is read fresh on every request.
 */
export class Recommender {
  private global?: Global;
  private building?: Promise<Global>;

  constructor(private o: { models: ModelStore; log?: Logger; ttlMs?: number }) {}

  private get log() {
    return this.o.log ?? silentLogger;
  }

  private async loadGlobal(): Promise<Global> {
    const now = Date.now();
    const since = new Date(now - 180 * DAY);
    const [profiles, reviewCounts, events] = await Promise.all([
      WorkerProfileModel.aggregate([{ $addFields: { embedding: "$embedding" } }, userLookup]),
      ReviewModel.aggregate([{ $group: { _id: "$worker_id", n: { $sum: 1 } } }]),
      InteractionModel.find({ created_at: { $gte: since } }).select("household_id worker_id type value created_at").lean(),
    ]);
    const reviews = new Map<string, number>(reviewCounts.map((r: any): [string, number] => [String(r._id), Number(r.n)]));
    const clicks = new Map<string, number>();
    const impressions = new Map<string, number>();
    const books30 = new Map<string, number>();
    const liked = new Map<string, Set<string>>();
    for (const e of events as any[]) {
      const w = String(e.worker_id);
      const h = String(e.household_id);
      if (e.type === "click") clicks.set(w, (clicks.get(w) ?? 0) + 1);
      if (e.type === "impression") impressions.set(w, (impressions.get(w) ?? 0) + 1);
      if (e.type === "book" && now - new Date(e.created_at).getTime() <= 30 * DAY) books30.set(w, (books30.get(w) ?? 0) + 1);
      if (POSITIVE.has(e.type) || (e.type === "review" && (e.value ?? 0) >= 4)) {
        if (!liked.has(h)) liked.set(h, new Set());
        liked.get(h)!.add(w);
      }
    }
    // bookings that predate interaction logging still count as "liked"
    for (const b of (await BookingModel.find({ created_at: { $gte: since } }).select("household_id worker_id").lean()) as any[]) {
      const h = String(b.household_id);
      if (!liked.has(h)) liked.set(h, new Set());
      liked.get(h)!.add(String(b.worker_id));
    }
    const posCount: Record<string, number> = {};
    const cooc: Cooc = {};
    for (const ws of liked.values()) {
      const list = [...ws];
      for (const a of list) {
        posCount[a] = (posCount[a] ?? 0) + 1;
        for (const b of list) {
          if (a === b) continue;
          (cooc[a] ??= {})[b] = (cooc[a]![b] ?? 0) + 1;
        }
      }
    }
    const workers: WorkerRow[] = (profiles as any[]).map((p) => {
      const userId = String(p.user_id);
      const created = p.created_at ? new Date(p.created_at).getTime() : now - 365 * DAY;
      return {
        view: {
          id: userId,
          service: p.service_type,
          city: p.city ?? null,
          rate: p.hourly_rate ?? null,
          rating: p.avg_rating ?? 0,
          reliability: p.reliability_score ?? 0,
          reviews: reviews.get(userId) ?? 0,
          experience: p.experience_years ?? 0,
          bookings30: books30.get(userId) ?? 0,
          embedding: Array.isArray(p.embedding) && p.embedding.length ? p.embedding : null,
          age_days: (now - created) / DAY,
          clicks: clicks.get(userId) ?? 0,
          impressions: impressions.get(userId) ?? 0,
        },
        card: {
          id: String(p._id),
          user_id: userId,
          full_name: p.user?.[0]?.full_name ?? null,
          service_type: p.service_type,
          bio: p.bio ?? null,
          skills: p.skills ?? [],
          experience_years: p.experience_years ?? 0,
          city: p.city ?? null,
          area: p.area ?? null,
          hourly_rate: p.hourly_rate ?? null,
          avg_rating: p.avg_rating ?? 0,
          reliability_score: p.reliability_score ?? 0,
          is_verified: p.is_verified ?? false,
        },
      };
    });
    this.log.info("recommender stats rebuilt", { workers: workers.length, events: events.length, households: liked.size });
    return { workers, cooc, posCount, builtAt: now };
  }

  private async globalStats() {
    const ttl = this.o.ttlMs ?? 5 * 60_000;
    if (this.global && Date.now() - this.global.builtAt < ttl) return this.global;
    this.building ??= this.loadGlobal().finally(() => (this.building = undefined));
    this.global = await this.building;
    return this.global;
  }

  /** The household's own history, read fresh (bookings, interactions, reviews, complaints). */
  async householdContext(householdId: string, workers: Map<string, WorkerView>): Promise<HouseholdCtx> {
    const [events, bookings, reviews, complaints] = await Promise.all([
      InteractionModel.find({ household_id: householdId }).select("worker_id type value").lean(),
      BookingModel.find({ household_id: householdId }).select("worker_id status hourly_rate").lean(),
      ReviewModel.find({ household_id: householdId }).select("worker_id rating").lean(),
      ComplaintModel.find({ raised_by: householdId }).select("worker_id").lean(),
    ]);
    const positive: string[] = [];
    const negative = new Set<string>();
    const completed = new Set<string>();
    const swiped = new Set<string>();
    const rates: number[] = [];
    for (const e of events as any[]) {
      const w = String(e.worker_id);
      if (POSITIVE.has(e.type)) positive.push(w);
      if (e.type === "cancel" || e.type === "dislike") negative.add(w);
      if (e.type === "like" || e.type === "dislike") swiped.add(w);
    }
    for (const b of bookings as any[]) {
      const w = String(b.worker_id);
      positive.push(w);
      if (b.status === "completed") completed.add(w);
      if (b.status === "cancelled") negative.add(w);
      const rate = b.hourly_rate ?? workers.get(w)?.rate;
      if (rate != null) rates.push(Number(rate));
    }
    for (const r of reviews as any[]) {
      const w = String(r.worker_id);
      if (r.rating >= 4) positive.push(w);
      if (r.rating <= 2) negative.add(w);
    }
    for (const c of complaints as any[]) negative.add(String(c.worker_id));

    const services: Record<string, number> = {};
    const known = positive.filter((w) => workers.has(w));
    for (const w of known) services[workers.get(w)!.service] = (services[workers.get(w)!.service] ?? 0) + 1;
    const liked = [...new Set(known)];
    const vecs = liked.map((w) => workers.get(w)!.embedding).filter((v): v is number[] => Boolean(v));
    const taste = vecs.length ? vecs[0]!.map((_, i) => vecs.reduce((s, v) => s + (v[i] ?? 0), 0) / vecs.length) : null;
    return {
      positive_services: services,
      positive_total: known.length,
      cities: [...new Set(liked.map((w) => workers.get(w)!.city).filter((c): c is string => Boolean(c)))],
      median_rate: median(rates),
      taste,
      positive_workers: liked,
      completed_workers: [...completed],
      negative_workers: [...negative],
      swiped_workers: [...swiped],
    };
  }

  /** `fresh`: leave out workers the household already swiped (the swipe deck wants new cards). */
  async feed(householdId: string, o: { limit?: number; serviceType?: string; city?: string; fresh?: boolean } = {}): Promise<Feed> {
    if (!mongoose.isValidObjectId(householdId)) throw new Error("invalid household id");
    const limit = Math.min(Math.max(o.limit ?? 10, 1), 30);
    const g = await this.globalStats();
    const byId = new Map(g.workers.map((w) => [w.view.id, w.view]));
    const ctx = await this.householdContext(householdId, byId);
    if (o.city) ctx.cities = [...new Set([o.city, ...ctx.cities])]; // an explicit city wins as context
    const pool = g.workers.filter(
      (w) =>
        (!o.serviceType || w.view.service === o.serviceType) &&
        !ctx.negative_workers.includes(w.view.id) &&
        !(o.fresh && ctx.swiped_workers?.includes(w.view.id)),
    );
    const model = this.o.models.get<{ model: GbdtSpec; explore_slots?: number }>("recommender");
    const usable = model && model.model.features.join() === RECO_FEATURES.join();
    const X = pool.map((w) => recoFeatures(ctx, w.view, g.cooc, g.posCount));
    const scores = X.map((x) => (usable ? gbdtProba(model!.model, x) : heuristicScore(x)));
    const isNew = X.map((x) => x[RECO_FEATURES.indexOf("is_new_worker")] === 1);
    const ranked = withExploration(scores, isNew, Math.min(pool.length, limit * 3), usable ? (model!.explore_slots ?? 2) : 2);

    const items: FeedItem[] = ranked.map((i) => {
      const reasons: ReasonCode[] = [];
      if (usable) {
        const contrib = gbdtContributions(model!.model, X[i]!);
        for (const [f, v] of Object.entries(contrib).sort((a, b) => b[1] - a[1])) {
          const code = REASON_OF[f as keyof typeof REASON_OF];
          if (v > 0.05 && code && !reasons.includes(code)) reasons.push(code);
          if (reasons.length === 2) break;
        }
      }
      if (isNew[i]) reasons.unshift("new_on_sahaai");
      return { ...pool[i]!.card, score: Math.round(scores[i]! * 1000) / 1000, reasons: reasons.slice(0, 2), is_new: isNew[i]! };
    });
    return {
      request_id: randomUUID(),
      model: usable ? "gbdt" : "heuristic",
      items: o.serviceType ? items.slice(0, limit) : diversify(items, limit),
    };
  }
}
