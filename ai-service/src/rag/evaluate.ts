/** Retrieval metrics for a test set where each query has exactly one relevant item. */
export interface EvalQuery {
  q: string;
  key: string;
  lang: string;
}

/** rank = 1-based position of the relevant item, or null if it wasn't retrieved. */
export const metricsFromRanks = (ranks: (number | null)[]) => {
  const n = ranks.length || 1;
  const at = (k: number) => ranks.filter((r) => r !== null && r <= k).length / n;
  return {
    n: ranks.length,
    recall1: at(1),
    recall3: at(3),
    recall5: at(5),
    mrr: ranks.reduce<number>((s, r) => s + (r ? 1 / r : 0), 0) / n,
    ndcg5: ranks.reduce<number>((s, r) => s + (r && r <= 5 ? 1 / Math.log2(r + 1) : 0), 0) / n,
  };
};

/** Position of `key` in a ranked list of keys, ignoring repeats (translations of one doc). */
export const rankOf = (rankedKeys: (string | undefined)[], key: string): number | null => {
  const seen: string[] = [];
  for (const k of rankedKeys) {
    if (!k || seen.includes(k)) continue;
    seen.push(k);
    if (k === key) return seen.length;
  }
  return null;
};
