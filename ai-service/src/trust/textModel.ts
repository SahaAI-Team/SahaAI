import type { Embedder } from "../infra/embedder.js";
import { predictProba, predictValue, tfidfTransform, type LinearSpec, type TfidfSpec } from "../ml/runtime.js";
import { CATEGORIES, SENTIMENTS, type Analysis } from "../nlp/schema.js";

export interface Guard {
  category: Analysis["category"];
  severity_floor: number;
  terms: string[];
}

interface Heads {
  category: LinearSpec;
  sentiment: LinearSpec;
  severity: LinearSpec;
}
export interface CharTextModel {
  version: number;
  vectorizer: TfidfSpec;
  heads: Heads;
  guards: Guard[];
}
export interface EmbedTextModel {
  version: number;
  features: "embedding";
  embedding_model?: string;
  heads: Heads;
  guards: Guard[];
}

export interface TextVerdict extends Omit<Analysis, "summary"> {
  /** Probability of the predicted category (how sure the classifier is). */
  confidence: number;
  method: "ml-embed" | "ml-char";
  /** Which safety guard fired, if any (forces a serious severity floor). */
  guard?: Analysis["category"];
}

const argmax = (p: number[]) => p.reduce((best, v, i) => (v > p[best]! ? i : best), 0);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Safety guard, identical to ml/train_trust_safety.py:apply_guards. Some words ("left the baby
 * alone", "गायब", "दारू") must never be scored as minor, whatever the classifier thinks.
 */
export const applyGuards = (text: string, v: Omit<TextVerdict, "method" | "confidence">, guards: Guard[]) => {
  const low = text.toLowerCase();
  for (const g of guards) {
    if (!g.terms.some((t) => low.includes(t))) continue;
    if (v.severity < g.severity_floor) {
      v.severity = g.severity_floor;
      if (v.category !== "safety_security" && v.category !== "theft_or_misconduct") v.category = g.category;
      v.sentiment = "negative";
      v.guard = g.category;
    }
    break;
  }
  return v;
};

const decide = (heads: Heads, x: Map<number, number> | number[]) => {
  const pc = predictProba(heads.category, x);
  const ps = predictProba(heads.sentiment, x);
  const ci = argmax(pc);
  const category = heads.category.classes![ci] as Analysis["category"];
  const sentiment = heads.sentiment.classes![argmax(ps)] as Analysis["sentiment"];
  if (!CATEGORIES.includes(category) || !SENTIMENTS.includes(sentiment)) throw new Error("model classes don't match the schema");
  return { category, sentiment, severity: clamp01(predictValue(heads.severity, x)), confidence: pc[ci]! };
};

/**
 * Classifies a review/complaint with the best available model:
 * sentence-embedding heads (semantic, multilingual) if exported and the embedder works,
 * otherwise the character n-gram model. Returns null when no model is available.
 */
export const classifyText = async (
  text: string,
  o: { embedModel?: EmbedTextModel | null; charModel?: CharTextModel | null; embedder?: Embedder },
): Promise<TextVerdict | null> => {
  if (o.embedModel && o.embedder && (!o.embedModel.embedding_model || o.embedModel.embedding_model === o.embedder.model)) {
    try {
      const v = decide(o.embedModel.heads, await o.embedder.embed(text));
      return { ...applyGuards(text, { ...v }, o.embedModel.guards), confidence: v.confidence, method: "ml-embed" };
    } catch {
      // embedding model unavailable -> fall through to the character model
    }
  }
  if (o.charModel) {
    const v = decide(o.charModel.heads, tfidfTransform(o.charModel.vectorizer, text));
    return { ...applyGuards(text, { ...v }, o.charModel.guards), confidence: v.confidence, method: "ml-char" };
  }
  return null;
};

/** Plain-language summary when no LLM is used (admins still see category + severity). */
export const templateSummary = (v: Pick<Analysis, "category" | "severity" | "sentiment">) => {
  if (v.sentiment === "positive") return "Positive feedback about the worker.";
  const level = v.severity >= 0.8 ? "Serious" : v.severity >= 0.6 ? "Significant" : v.severity >= 0.4 ? "Recurring" : "Minor";
  return `${level} ${v.category.replace(/_/g, " ")} issue reported (auto-classified).`;
};

/** Complaint priority for the admin desk, from severity. */
export const priorityOf = (severity: number) =>
  severity >= 0.8 ? "urgent" : severity >= 0.6 ? "high" : severity >= 0.4 ? "medium" : "low";
