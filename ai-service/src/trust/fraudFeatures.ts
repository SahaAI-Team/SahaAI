/**
 * Behavioural features for the fake-review detector. Names and ORDER must match
 * ml/synthetic_fraud.py:FRAUD_FEATURES (the model file lists them and is checked at load).
 * `fraudFeatureVector` is pure (unit-tested); `loadFraudInputs` gathers the data from MongoDB.
 */
export const FRAUD_FEATURES = [
  "reviewer_account_age_days_log",
  "reviewer_review_count_log",
  "reviewer_reviews_last_24h",
  "reviewer_rating_std",
  "rating_deviation",
  "booking_to_review_hours_log",
  "text_length_log",
  "duplicate_text_score",
  "reviewer_share_of_worker_reviews",
  "worker_review_burst",
  "is_extreme_rating",
  "pair_review_count",
] as const;

export interface ReviewLite {
  id: string;
  householdId: string;
  workerId: string;
  rating: number;
  comment: string | null;
  createdAt: Date;
}

export interface FraudInputs {
  review: ReviewLite;
  reviewerCreatedAt: Date | null;
  bookingCreatedAt: Date | null;
  reviewerReviews: ReviewLite[]; // all reviews by this household (including this one)
  workerReviews: ReviewLite[]; // all reviews of this worker (including this one)
  recentReviews: ReviewLite[]; // other reviews in the last 30 days, for copy-paste detection
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Prior mean when the worker has no other reviews (platform-wide average). */
const PRIOR_MEAN_RATING = 4.2;

const shingles = (s: string, n = 3) => {
  const t = s.toLowerCase().replace(/\s+/g, " ").trim();
  const out = new Set<string>();
  const cps = Array.from(t);
  for (let i = 0; i + n <= cps.length; i++) out.add(cps.slice(i, i + n).join(""));
  return out;
};

export const jaccard = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
};

const std = (xs: number[]) => {
  if (xs.length < 2) return 0;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length);
};

export const fraudFeatureVector = (f: FraudInputs): number[] => {
  const r = f.review;
  const t = r.createdAt.getTime();
  const others = f.workerReviews.filter((w) => w.id !== r.id);
  const workerMean = others.length ? others.reduce((s, w) => s + w.rating, 0) / others.length : PRIOR_MEAN_RATING;
  const accountAgeDays = f.reviewerCreatedAt ? Math.max(0, (t - f.reviewerCreatedAt.getTime()) / DAY) : 0;
  const hours = f.bookingCreatedAt ? Math.max(0, (t - f.bookingCreatedAt.getTime()) / HOUR) : 0;
  const last24 = f.reviewerReviews.filter((x) => x.id !== r.id && t - x.createdAt.getTime() <= DAY && x.createdAt.getTime() <= t).length;

  let dup = 0;
  if (r.comment && r.comment.trim().length >= 8) {
    const mine = shingles(r.comment);
    for (const o of f.recentReviews) {
      if (o.id === r.id || !o.comment) continue;
      dup = Math.max(dup, jaccard(mine, shingles(o.comment)));
    }
  }

  const byReviewer = f.workerReviews.filter((w) => w.householdId === r.householdId);
  const share = f.workerReviews.length ? byReviewer.length / f.workerReviews.length : 0;

  const workerTimes = f.workerReviews.map((w) => w.createdAt.getTime());
  const first = Math.min(...workerTimes, t);
  const weeks = Math.max(1, (t - first) / (7 * DAY));
  const last7 = f.workerReviews.filter((w) => t - w.createdAt.getTime() <= 7 * DAY && w.createdAt.getTime() <= t).length;
  const burst = last7 / (f.workerReviews.length / weeks + 1);

  const pair = byReviewer.filter((w) => w.id !== r.id && w.createdAt.getTime() <= t).length;

  return [
    Math.log1p(accountAgeDays),
    Math.log1p(f.reviewerReviews.length),
    last24,
    std(f.reviewerReviews.map((x) => x.rating)),
    Math.abs(r.rating - workerMean),
    Math.log1p(hours),
    Math.log1p((r.comment ?? "").length),
    dup,
    share,
    burst,
    r.rating === 1 || r.rating === 5 ? 1 : 0,
    pair,
  ];
};

/** Human-readable reasons for the strongest contributors (shown to admins). */
export const REASON_TEXT: Record<(typeof FRAUD_FEATURES)[number], string> = {
  reviewer_account_age_days_log: "very new reviewer account",
  reviewer_review_count_log: "unusual number of reviews from this account",
  reviewer_reviews_last_24h: "many reviews from this account in 24 hours",
  reviewer_rating_std: "this account always gives the same rating",
  rating_deviation: "rating far from the worker's usual rating",
  booking_to_review_hours_log: "reviewed unusually soon after booking",
  text_length_log: "very short or empty comment",
  duplicate_text_score: "text copied from another recent review",
  reviewer_share_of_worker_reviews: "one household wrote many of this worker's reviews",
  worker_review_burst: "sudden burst of reviews for this worker",
  is_extreme_rating: "extreme rating (1 or 5 stars)",
  pair_review_count: "same household reviewed this worker repeatedly",
};
