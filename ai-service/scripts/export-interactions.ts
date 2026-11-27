/**
 * Exports REAL logged feeds as recommender training data:
 *   npm run ml:export-interactions        -> ../ml/data/interactions.csv
 *   python ml/train_recommender.py --data ml/data/interactions.csv
 *
 * One row per impression (a worker card shown to a household). Label = the household sent
 * a booking request to that worker within 7 days; click = they opened the profile.
 * Features are POINT-IN-TIME: history-based features (affinity, taste, co-occurrence,
 * popularity, CTR) only use events from before the day the card was shown, so the model is
 * never trained on information it wouldn't have had at serving time. Worker attributes
 * (rating, reliability) are today's values — a documented approximation.
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";
import { InteractionModel, WorkerProfileModel } from "../src/models/index.js";
import { userLookup } from "../src/rag/mongoVectorStore.js";
import { RECO_FEATURES, recoFeatures, type Cooc, type HouseholdCtx, type WorkerView } from "../src/recsys/features.js";

const DAY = 86_400_000;
const POSITIVE = new Set(["click", "like", "book", "booking_accepted", "complete"]);
const config = loadConfig();
await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB });

type Ev = { h: string; w: string; type: string; value: number | null; t: number; req: string | null };
const events: Ev[] = ((await InteractionModel.find().sort({ created_at: 1 }).lean()) as any[]).map((e) => ({
  h: String(e.household_id),
  w: String(e.worker_id),
  type: e.type,
  value: e.value ?? null,
  t: new Date(e.created_at).getTime(),
  req: e.request_id ?? null,
}));
const impressions = events.filter((e) => e.type === "impression");
if (!impressions.length) {
  console.log("No impressions logged yet: open the household home screen a few times first.");
  process.exit(0);
}

const profiles = (await WorkerProfileModel.aggregate([userLookup])) as any[];
const base = new Map<string, Omit<WorkerView, "bookings30" | "clicks" | "impressions" | "reviews"> & { reviewsNow: number }>();
for (const p of profiles) {
  base.set(String(p.user_id), {
    id: String(p.user_id),
    service: p.service_type,
    city: p.city ?? null,
    rate: p.hourly_rate ?? null,
    rating: p.avg_rating ?? 0,
    reliability: p.reliability_score ?? 0,
    experience: p.experience_years ?? 0,
    embedding: p.embedding?.length ? p.embedding : null,
    age_days: 0,
    reviewsNow: 0,
  });
}
const created = new Map(profiles.map((p) => [String(p.user_id), new Date(p.created_at ?? 0).getTime()]));

const t0 = events[0]!.t;
const rows: string[] = [[...RECO_FEATURES, "label", "click", "session", "t"].join(",")];
const byDay = new Map<number, Ev[]>();
for (const e of impressions) {
  const d = Math.floor((e.t - t0) / DAY);
  if (!byDay.has(d)) byDay.set(d, []);
  byDay.get(d)!.push(e);
}

for (const [day, imps] of [...byDay.entries()].sort((a, b) => a[0] - b[0])) {
  const cutoff = t0 + day * DAY;
  const past = events.filter((e) => e.t < cutoff);
  // platform stats as of the start of that day
  const clicks = new Map<string, number>();
  const impr = new Map<string, number>();
  const books30 = new Map<string, number>();
  const reviews = new Map<string, number>();
  const liked = new Map<string, Set<string>>();
  for (const e of past) {
    if (e.type === "click") clicks.set(e.w, (clicks.get(e.w) ?? 0) + 1);
    if (e.type === "impression") impr.set(e.w, (impr.get(e.w) ?? 0) + 1);
    if (e.type === "book" && cutoff - e.t <= 30 * DAY) books30.set(e.w, (books30.get(e.w) ?? 0) + 1);
    if (e.type === "review") reviews.set(e.w, (reviews.get(e.w) ?? 0) + 1);
    if (POSITIVE.has(e.type) || (e.type === "review" && (e.value ?? 0) >= 4)) {
      if (!liked.has(e.h)) liked.set(e.h, new Set());
      liked.get(e.h)!.add(e.w);
    }
  }
  const posCount: Record<string, number> = {};
  const cooc: Cooc = {};
  for (const ws of liked.values()) {
    for (const a of ws) {
      posCount[a] = (posCount[a] ?? 0) + 1;
      for (const b of ws) if (a !== b) (cooc[a] ??= {})[b] = (cooc[a]![b] ?? 0) + 1;
    }
  }
  const view = (id: string): WorkerView | null => {
    const b = base.get(id);
    if (!b) return null;
    return {
      ...b,
      age_days: (cutoff - (created.get(id) ?? cutoff)) / DAY,
      reviews: reviews.get(id) ?? 0,
      bookings30: books30.get(id) ?? 0,
      clicks: clicks.get(id) ?? 0,
      impressions: impr.get(id) ?? 0,
    };
  };
  const ctxCache = new Map<string, HouseholdCtx>();
  const ctxOf = (h: string): HouseholdCtx => {
    if (ctxCache.has(h)) return ctxCache.get(h)!;
    const mine = past.filter((e) => e.h === h);
    const pos = mine.filter((e) => POSITIVE.has(e.type) || (e.type === "review" && (e.value ?? 0) >= 4)).map((e) => e.w);
    const known = pos.filter((w) => base.has(w));
    const services: Record<string, number> = {};
    for (const w of known) services[base.get(w)!.service] = (services[base.get(w)!.service] ?? 0) + 1;
    const likedW = [...new Set(known)];
    const vecs = likedW.map((w) => base.get(w)!.embedding).filter((v): v is number[] => Boolean(v));
    const rates = mine.filter((e) => e.type === "book").map((e) => base.get(e.w)?.rate).filter((r): r is number => r != null).sort((a, b) => a - b);
    const ctx: HouseholdCtx = {
      positive_services: services,
      positive_total: known.length,
      cities: [...new Set(likedW.map((w) => base.get(w)!.city).filter((c): c is string => Boolean(c)))],
      median_rate: rates.length ? rates[Math.floor(rates.length / 2)]! : null,
      taste: vecs.length ? vecs[0]!.map((_, i) => vecs.reduce((s, v) => s + (v[i] ?? 0), 0) / vecs.length) : null,
      positive_workers: likedW,
      completed_workers: [...new Set(mine.filter((e) => e.type === "complete").map((e) => e.w))],
      negative_workers: [...new Set(mine.filter((e) => e.type === "cancel" || (e.type === "review" && (e.value ?? 5) <= 2)).map((e) => e.w))],
    };
    ctxCache.set(h, ctx);
    return ctx;
  };
  for (const imp of imps) {
    const w = view(imp.w);
    if (!w) continue;
    const x = recoFeatures(ctxOf(imp.h), w, cooc, posCount);
    const later = events.filter((e) => e.h === imp.h && e.w === imp.w && e.t >= imp.t && e.t - imp.t <= 7 * DAY);
    const label = later.some((e) => e.type === "book") ? 1 : 0;
    const click = later.some((e) => e.type === "click") ? 1 : 0;
    rows.push([...x.map((v) => v.toFixed(6)), label, click, imp.req ?? `${imp.h}-${day}`, ((imp.t - t0) / DAY).toFixed(4)].join(","));
  }
}
const out = new URL("../../ml/data/interactions.csv", import.meta.url);
writeFileSync(out, rows.join("\n"));
console.log(`exported ${rows.length - 1} impressions to ml/data/interactions.csv`);
await mongoose.disconnect();
