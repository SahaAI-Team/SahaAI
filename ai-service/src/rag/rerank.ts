export const RERANK_WEIGHTS = { similarity: 0.6, reliability: 0.25, recency: 0.15 } as const;
/** reliability_score is assumed to be on a 0-100 scale (the main API defaults it to 0). */
export const RELIABILITY_MAX = 100;
export const RECENCY_HALF_LIFE_DAYS = 90;

export interface Rankable {
  similarity: number; // 0..1
  reliabilityScore?: number | null; // omitted for knowledge documents
  updatedAt: Date;
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));

export const recencyScore = (updatedAt: Date, now = new Date()): number => {
  const ageDays = Math.max(0, (now.getTime() - updatedAt.getTime()) / 86_400_000);
  return Math.pow(0.5, ageDays / RECENCY_HALF_LIFE_DAYS);
};

export const rerankScore = (c: Rankable, now = new Date()): number => {
  const w = RERANK_WEIGHTS;
  const sim = clamp01(c.similarity);
  const rec = recencyScore(c.updatedAt, now);
  if (c.reliabilityScore == null) {
    // No reliability signal (documents): renormalise over the remaining weights.
    return (w.similarity * sim + w.recency * rec) / (w.similarity + w.recency);
  }
  const rel = clamp01(c.reliabilityScore / RELIABILITY_MAX);
  return w.similarity * sim + w.reliability * rel + w.recency * rec;
};

export const rerank = <T extends Rankable>(
  items: T[],
  k: number,
  now = new Date(),
): (T & { score: number })[] =>
  items
    .map((i) => ({ ...i, score: rerankScore(i, now) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
