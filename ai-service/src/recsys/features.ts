/**
 * Recommendation features — a line-by-line port of ml/reco_features.py (same names, same
 * order, same formulas). tests/unit/recsys.test.ts replays the `checks` exported with the
 * model, so any drift between Python training and TS serving fails the tests.
 */
export const RECO_FEATURES = [
  "service_affinity",
  "city_match",
  "price_fit",
  "rating",
  "reliability",
  "review_count_log",
  "experience",
  "popularity_log",
  "taste_similarity",
  "cf_score",
  "booked_before",
  "negative_history",
  "is_new_worker",
  "ctr_prior",
] as const;

export interface HouseholdCtx {
  positive_services: Record<string, number>;
  positive_total: number;
  cities: string[];
  median_rate: number | null;
  taste: number[] | null;
  positive_workers: string[];
  completed_workers: string[];
  negative_workers: string[];
  /** workers swiped left or right in the feed (only used to skip them) */
  swiped_workers?: string[];
}

export interface WorkerView {
  id: string;
  service: string;
  city: string | null;
  rate: number | null;
  rating: number;
  reliability: number;
  reviews: number;
  experience: number;
  bookings30: number;
  embedding: number[] | null;
  age_days: number;
  clicks: number;
  impressions: number;
}

export type Cooc = Record<string, Record<string, number>>;

const cos01 = (a: number[] | null, b: number[] | null) => {
  if (!a?.length || !b?.length) return 0.5;
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  if (!na || !nb) return 0.5;
  return (1 + dot / Math.sqrt(na * nb)) / 2;
};

export const recoFeatures = (h: HouseholdCtx, w: WorkerView, cooc: Cooc, posCount: Record<string, number>): number[] => {
  const total = h.positive_total;
  const affinity = total ? (h.positive_services[w.service] ?? 0) / total : 0;
  const cities = h.cities.filter(Boolean).map((c) => c.toLowerCase());
  const city = (w.city ?? "").toLowerCase();
  const cityMatch = !cities.length || !city ? 0.5 : cities.includes(city) ? 1 : 0;
  const m = h.median_rate;
  const r = w.rate;
  const priceFit = !m || r == null ? 0.5 : Math.exp(-Math.abs(r - m) / m);
  let cf = 0;
  const nw = posCount[w.id] ?? 0;
  for (const j of h.positive_workers) {
    if (j === w.id) continue;
    const c = cooc[j]?.[w.id] ?? 0;
    const nj = posCount[j] ?? 0;
    if (c && nj && nw) cf += c / Math.sqrt(nj * nw);
  }
  return [
    affinity,
    cityMatch,
    priceFit,
    (w.rating || 0) / 5,
    (w.reliability || 0) / 100,
    Math.log1p(w.reviews || 0),
    Math.min(w.experience || 0, 20) / 20,
    Math.log1p(w.bookings30 || 0),
    cos01(h.taste, w.embedding),
    Math.log1p(cf),
    h.completed_workers.includes(w.id) ? 1 : 0,
    h.negative_workers.includes(w.id) ? 1 : 0,
    (w.age_days ?? 999) < 30 || (w.reviews || 0) < 3 ? 1 : 0,
    ((w.clicks || 0) + 1) / ((w.impressions || 0) + 10),
  ];
};

/** Top-k by score, with the best `slots` new workers guaranteed a place (same as Python). */
export const withExploration = (scores: number[], isNew: boolean[], k = 10, slots = 2): number[] => {
  const order = scores.map((_, i) => i).sort((a, b) => scores[b]! - scores[a]!);
  const newBest = order.filter((i) => isNew[i]).slice(0, slots);
  const top = order.filter((i) => !newBest.includes(i)).slice(0, k - newBest.length);
  return [...top, ...newBest].sort((a, b) => scores[b]! - scores[a]!);
};
