import { z } from "zod";
import type { EventBus } from "../infra/events.js";
import { LlmError, type LlmClient } from "../infra/llm.js";
import type { Logger } from "../infra/logger.js";
import type { TrustAnalysis, TrustSafety } from "../trust/service.js";
import { priorityOf } from "../trust/textModel.js";
import { analyzeText } from "./analyzer.js";
import type { Analysis } from "./schema.js";

export const analyzeRequestSchema = z.object({
  source: z.enum(["review", "complaint"]).default("review"),
  sourceId: z.string().min(1).max(64), // reviewId or complaintId
  workerId: z.string().regex(/^[0-9a-f]{24}$/i),
  // may be empty for a star-only review (the fake-review check still runs); complaints need text
  text: z.string().trim().max(4000),
  rating: z.number().int().min(1).max(5).optional(),
}).refine((r) => r.text.length > 0 || (r.source === "review" && r.rating !== undefined), {
  message: "text is required (or a rating, for a review)",
});
export type AnalyzeRequest = z.infer<typeof analyzeRequestSchema>;

export interface TrustFields extends Partial<Omit<TrustAnalysis, keyof Analysis>> {
  fraud_score?: number | null;
  suspected_fake?: boolean;
  fraud_reasons?: string[];
}

export interface AnalysisRepo {
  save(a: { source: string; sourceId: string; workerId: string } & Analysis & TrustFields): Promise<void>;
  /** Writes the ML labels onto the complaint itself so the admin desk can sort by priority. */
  annotateComplaint?(
    complaintId: string,
    a: { category: string; sentiment: string; severity: number; priority: string; escalated: boolean; summary: string },
  ): Promise<void>;
}

/** Runs after the HTTP response has been sent. Never throws to the caller. */
export const processAnalysis = async (
  deps: { llm: LlmClient; analysisRepo: AnalysisRepo; bus: EventBus; log: Logger; trust?: TrustSafety },
  req: AnalyzeRequest,
): Promise<"analyzed" | "failed"> => {
  try {
    if (deps.trust) return await processWithTrust(deps as typeof deps & { trust: TrustSafety }, req);
    if (!req.text) {
      // star-only review: nothing to analyse, but the score must still follow the new rating
      await deps.bus.emitReliabilityRecompute({ workerId: req.workerId, reviewId: req.sourceId, sentiment: "unanalyzed", severity: 0 });
      return "analyzed";
    }
    const analysis = await analyzeText(deps.llm, req.text, req.rating);
    await deps.analysisRepo.save({ source: req.source, sourceId: req.sourceId, workerId: req.workerId, ...analysis });
    await deps.bus.emitReliabilityRecompute({
      workerId: req.workerId,
      reviewId: req.sourceId,
      sentiment: analysis.sentiment,
      severity: analysis.severity,
    });
    return "analyzed";
  } catch (err) {
    deps.log.error("nlp analysis failed", { sourceId: req.sourceId, err: String(err) });
    if (err instanceof LlmError) {
      // The model is unavailable (e.g. no GROQ_API_KEY), not the text: still refresh the
      // reliability score from the new star rating so it doesn't go stale.
      await deps.bus
        .emitReliabilityRecompute({ workerId: req.workerId, reviewId: req.sourceId, sentiment: "unanalyzed", severity: 0 })
        .catch(() => undefined);
    }
    return "failed";
  }
};

/** ML-first path: classifier (+ LLM when unsure/serious) and, for reviews, the fake-review score. */
const processWithTrust = async (
  deps: { analysisRepo: AnalysisRepo; bus: EventBus; log: Logger; trust: TrustSafety },
  req: AnalyzeRequest,
): Promise<"analyzed"> => {
  const a = req.text ? await deps.trust.analyze(req.text, req.rating) : ratingOnlyAnalysis(req.rating ?? 3);
  const fraud =
    req.source === "review"
      ? await deps.trust.scoreReview(req.sourceId).catch((err) => {
          deps.log.warn("fraud scoring failed", { err: String(err) });
          return null;
        })
      : null;
  await deps.analysisRepo.save({
    source: req.source,
    sourceId: req.sourceId,
    workerId: req.workerId,
    ...a,
    fraud_score: fraud?.score ?? null,
    suspected_fake: fraud?.flagged ?? false,
    fraud_reasons: fraud?.reasons ?? [],
  });
  if (req.source === "complaint") {
    await deps.analysisRepo.annotateComplaint?.(req.sourceId, {
      category: a.category,
      sentiment: a.sentiment,
      severity: a.severity,
      priority: priorityOf(a.severity),
      escalated: a.escalate,
      summary: a.summary,
    });
  }
  if (a.escalate) deps.log.warn("trust & safety: escalated", { source: req.source, sourceId: req.sourceId, category: a.category });
  if (fraud?.flagged) deps.log.warn("trust & safety: suspected fake review", { sourceId: req.sourceId, reasons: fraud.reasons });
  await deps.bus.emitReliabilityRecompute({
    workerId: req.workerId,
    reviewId: req.sourceId,
    sentiment: a.sentiment,
    severity: a.severity,
  });
  return "analyzed";
};

/** A review with stars but no comment: sentiment from the stars, no conduct signal. */
export const ratingOnlyAnalysis = (rating: number): TrustAnalysis => {
  const sentiment = rating >= 4 ? "positive" : rating === 3 ? "neutral" : "negative";
  return {
    sentiment,
    category: "other",
    severity: sentiment === "negative" ? 0.2 : 0,
    summary: `${rating}-star rating without a comment.`,
    method: "rating",
    confidence: null,
    escalate: false,
    guard: null,
    ml: null,
  };
};
