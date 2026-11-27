import mongoose from "mongoose";
import type { Embedder } from "../infra/embedder.js";
import { LlmError, type LlmClient } from "../infra/llm.js";
import type { Logger } from "../infra/logger.js";
import { gbdtContributions, gbdtProba, type GbdtSpec } from "../ml/runtime.js";
import type { ModelStore } from "../ml/modelStore.js";
import { BookingModel, ReviewModel, UserModel } from "../models/index.js";
import { analyzeText as llmAnalyze } from "../nlp/analyzer.js";
import type { Analysis } from "../nlp/schema.js";
import { FRAUD_FEATURES, fraudFeatureVector, REASON_TEXT, type FraudInputs, type ReviewLite } from "./fraudFeatures.js";
import { classifyText, templateSummary, type CharTextModel, type EmbedTextModel, type TextVerdict } from "./textModel.js";

/** Below this classifier confidence, ask the LLM for a second opinion. */
export const LOW_CONFIDENCE = 0.55;
/** Serious cases always get an LLM read (and a written summary for admins) when available. */
export const LLM_REVIEW_SEVERITY = 0.6;

export interface TrustAnalysis extends Analysis {
  method: "ml-embed" | "ml-char" | "llm" | "ml+llm" | "rating";
  confidence: number | null;
  escalate: boolean;
  guard: string | null;
  ml: TextVerdict | null;
}

export interface FraudVerdict {
  score: number;
  flagged: boolean;
  reasons: string[];
}

export const shouldEscalate = (a: Pick<Analysis, "category" | "severity">) =>
  a.severity >= 0.8 || (["safety_security", "theft_or_misconduct"].includes(a.category) && a.severity >= 0.6);

/**
 * ML-first trust & safety:
 *   1. the exported classifier labels every review/complaint (free, ~1 ms, works offline);
 *   2. the LLM is only consulted when the classifier is unsure or the case looks serious;
 *   3. safety guards can only raise severity, never lower it.
 * This keeps LLM calls (cost, latency, rate limits) to the cases that need judgement.
 */
export class TrustSafety {
  constructor(
    private o: { models: ModelStore; embedder?: Embedder; llm: LlmClient; llmConfigured: boolean; log: Logger },
  ) {}

  async analyze(text: string, rating?: number): Promise<TrustAnalysis> {
    const ml = await classifyText(text, {
      embedModel: this.o.models.get<EmbedTextModel>("trust_text_embed"),
      charModel: this.o.models.get<CharTextModel>("trust_text"),
      ...(this.o.embedder ? { embedder: this.o.embedder } : {}),
    });
    const wantLlm = !ml || ml.confidence < LOW_CONFIDENCE || ml.severity >= LLM_REVIEW_SEVERITY;

    if (wantLlm && this.o.llmConfigured) {
      try {
        const llm = await llmAnalyze(this.o.llm, text, rating);
        // A guard hit means a safety word was present: the LLM may refine, but not downgrade.
        const severity = ml?.guard ? Math.max(llm.severity, ml.severity) : llm.severity;
        const category =
          ml?.guard && !["safety_security", "theft_or_misconduct"].includes(llm.category) ? ml.category : llm.category;
        const final = { ...llm, category, severity };
        return {
          ...final,
          method: ml ? "ml+llm" : "llm",
          confidence: ml?.confidence ?? null,
          escalate: shouldEscalate(final),
          guard: ml?.guard ?? null,
          ml,
        };
      } catch (err) {
        if (!ml) throw err;
        if (!(err instanceof LlmError)) this.o.log.warn("LLM analysis failed; keeping the ML verdict", { err: String(err) });
      }
    }
    if (!ml) throw new LlmError("unavailable", "no trust model exported and no LLM configured");
    const { method, confidence, guard, ...labels } = ml;
    return {
      ...labels,
      summary: templateSummary(labels),
      method,
      confidence,
      escalate: shouldEscalate(labels),
      guard: guard ?? null,
      ml,
    };
  }

  /** Fake-review probability for a stored review, or null if the model isn't exported. */
  async scoreReview(reviewId: string): Promise<FraudVerdict | null> {
    const model = this.o.models.get<{ model: GbdtSpec; threshold: number }>("trust_fraud");
    if (!model) return null;
    if (model.model.features.join() !== FRAUD_FEATURES.join()) {
      this.o.log.error("fraud model features don't match fraudFeatures.ts; skipping");
      return null;
    }
    const inputs = await loadFraudInputs(reviewId);
    if (!inputs) return null;
    return scoreFraud(model, inputs);
  }
}

export const scoreFraud = (model: { model: GbdtSpec; threshold: number }, inputs: FraudInputs): FraudVerdict => {
  const x = fraudFeatureVector(inputs);
  const score = gbdtProba(model.model, x);
  const contrib = gbdtContributions(model.model, x);
  const reasons = Object.entries(contrib)
    .filter(([, v]) => v > 0.15)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([f]) => REASON_TEXT[f as keyof typeof REASON_TEXT] ?? f);
  return { score: Math.round(score * 1000) / 1000, flagged: score >= model.threshold, reasons };
};

const toLite = (r: any): ReviewLite => ({
  id: String(r._id),
  householdId: String(r.household_id),
  workerId: String(r.worker_id),
  rating: Number(r.rating),
  comment: r.comment ?? null,
  createdAt: new Date(r.created_at ?? r._id.getTimestamp()),
});

export const loadFraudInputs = async (reviewId: string): Promise<FraudInputs | null> => {
  if (!mongoose.isValidObjectId(reviewId)) return null;
  const raw = await ReviewModel.findById(reviewId).lean();
  if (!raw) return null;
  const review = toLite(raw);
  const since = new Date(review.createdAt.getTime() - 30 * 86_400_000);
  const [reviewer, booking, reviewerReviews, workerReviews, recent] = await Promise.all([
    UserModel.findById(review.householdId).lean(),
    raw.booking_id ? BookingModel.findById(raw.booking_id).lean() : null,
    ReviewModel.find({ household_id: review.householdId }).lean(),
    ReviewModel.find({ worker_id: review.workerId }).lean(),
    ReviewModel.find({ created_at: { $gte: since }, comment: { $nin: [null, ""] } }).sort({ created_at: -1 }).limit(300).lean(),
  ]);
  return {
    review,
    reviewerCreatedAt: reviewer ? new Date((reviewer as any).created_at ?? (reviewer as any)._id.getTimestamp()) : null,
    bookingCreatedAt: booking ? new Date((booking as any).created_at ?? (booking as any)._id.getTimestamp()) : null,
    reviewerReviews: reviewerReviews.map(toLite),
    workerReviews: workerReviews.map(toLite),
    recentReviews: recent.map(toLite),
  };
};
