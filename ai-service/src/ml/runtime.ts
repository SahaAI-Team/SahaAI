/**
 * Runs the scikit-learn models exported by ml/export.py, in plain TypeScript.
 * Exactness matters: every exported file carries `checks` (inputs + sklearn's outputs) and
 * tests/unit/ml-runtime.test.ts replays them, so a mismatch fails CI instead of silently
 * degrading predictions.
 */

export type SparseVector = Map<number, number>;

// ---------- TF-IDF, analyzer="char_wb" (character n-grams inside word boundaries) ----------

export interface TfidfSpec {
  type: "tfidf_char_wb";
  ngram_range: [number, number];
  lowercase: boolean;
  sublinear_tf: boolean;
  norm: "l2" | null;
  vocabulary: Record<string, number>;
  idf: number[];
}

/** Mirrors sklearn's _char_wb_ngrams: pad each whitespace-separated word with spaces. */
export const charWbNgrams = (text: string, [minN, maxN]: [number, number]): string[] => {
  const out: string[] = [];
  for (const word of text.replace(/\s\s+/g, " ").split(/\s+/).filter(Boolean)) {
    const w = Array.from(` ${word} `); // code points, like Python str indexing
    for (let n = minN; n <= maxN; n++) {
      let offset = 0;
      out.push(w.slice(offset, offset + n).join(""));
      while (offset + n < w.length) {
        offset++;
        out.push(w.slice(offset, offset + n).join(""));
      }
      if (offset === 0) break; // short word: counted once
    }
  }
  return out;
};

export const tfidfTransform = (spec: TfidfSpec, text: string): SparseVector => {
  const doc = spec.lowercase ? text.toLowerCase() : text;
  const counts: SparseVector = new Map();
  for (const g of charWbNgrams(doc, spec.ngram_range)) {
    const j = spec.vocabulary[g];
    if (j !== undefined) counts.set(j, (counts.get(j) ?? 0) + 1);
  }
  let norm = 0;
  for (const [j, c] of counts) {
    const v = (spec.sublinear_tf ? 1 + Math.log(c) : c) * spec.idf[j]!;
    counts.set(j, v);
    norm += v * v;
  }
  if (spec.norm === "l2" && norm > 0) {
    const s = Math.sqrt(norm);
    for (const [j, v] of counts) counts.set(j, v / s);
  }
  return counts;
};

// ---------- linear heads ----------

export interface LinearSpec {
  type: "logreg" | "ridge";
  coef: number[][];
  intercept: number[];
  classes?: string[];
}

const dot = (row: number[], x: SparseVector | number[]) => {
  let s = 0;
  if (Array.isArray(x)) for (let i = 0; i < x.length; i++) s += row[i]! * x[i]!;
  else for (const [j, v] of x) s += row[j]! * v;
  return s;
};

export const linearScores = (spec: LinearSpec, x: SparseVector | number[]) =>
  spec.coef.map((row, k) => dot(row, x) + spec.intercept[k]!);

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/** Class probabilities, same order as spec.classes (sklearn predict_proba). */
export const predictProba = (spec: LinearSpec, x: SparseVector | number[]): number[] => {
  const z = linearScores(spec, x);
  if (z.length === 1) {
    const p = sigmoid(z[0]!);
    return [1 - p, p];
  }
  const m = Math.max(...z);
  const e = z.map((v) => Math.exp(v - m));
  const sum = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / sum);
};

export const predictValue = (spec: LinearSpec, x: SparseVector | number[]) => linearScores(spec, x)[0]!;

// ---------- gradient-boosted trees (binary) ----------

export interface TreeSpec {
  feature: number[];
  threshold: number[];
  left: number[];
  right: number[];
  value: number[];
}
export interface GbdtSpec {
  type: "gbdt_binary";
  features: string[];
  init: number;
  learning_rate: number;
  trees: TreeSpec[];
}

const leaf = (t: TreeSpec, x: number[]) => {
  let node = 0;
  while (t.left[node] !== -1) node = x[t.feature[node]!]! <= t.threshold[node]! ? t.left[node]! : t.right[node]!;
  return t.value[node]!;
};

export const gbdtProba = (spec: GbdtSpec, x: number[]) =>
  sigmoid(spec.init + spec.learning_rate * spec.trees.reduce((s, t) => s + leaf(t, x), 0));

/**
 * Per-feature contributions to the log-odds (Saabas method): each split on the decision path
 * is credited with the change in node value it causes. Explains a flag to admins
 * ("new account", "copy-pasted text") without shipping SHAP.
 */
export const gbdtContributions = (spec: GbdtSpec, x: number[]): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const t of spec.trees) {
    let node = 0;
    while (t.left[node] !== -1) {
      const f = spec.features[t.feature[node]!]!;
      const next = x[t.feature[node]!]! <= t.threshold[node]! ? t.left[node]! : t.right[node]!;
      out[f] = (out[f] ?? 0) + spec.learning_rate * (t.value[next]! - t.value[node]!);
      node = next;
    }
  }
  return out;
};
