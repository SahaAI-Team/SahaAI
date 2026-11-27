import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LlmError, type LlmClient } from "../../src/infra/llm.js";
import { silentLogger } from "../../src/infra/logger.js";
import type { ModelStore } from "../../src/ml/modelStore.js";
import { ratingOnlyAnalysis } from "../../src/nlp/service.js";
import { FRAUD_FEATURES, fraudFeatureVector, jaccard, type FraudInputs, type ReviewLite } from "../../src/trust/fraudFeatures.js";
import { scoreFraud, shouldEscalate, TrustSafety } from "../../src/trust/service.js";
import { applyGuards, classifyText, priorityOf, templateSummary, type CharTextModel } from "../../src/trust/textModel.js";

const charModel = JSON.parse(readFileSync(new URL("../../models/trust_text.json", import.meta.url), "utf8")) as CharTextModel;
const fraudModel = JSON.parse(readFileSync(new URL("../../models/trust_fraud.json", import.meta.url), "utf8"));
const storeWith = (m: Record<string, unknown>) => ({ get: (n: string) => (m[n] as never) ?? null }) as unknown as ModelStore;

describe("text classifier + safety guards", () => {
  it("labels clear cases in every language", async () => {
    const cases: [string, string][] = [
      ["left my baby alone at home and went out", "safety_security"],
      ["मेरे बच्चे को घर पर अकेला छोड़कर बाहर चली गईं", "safety_security"],
      ["सोन्याची अंगठी हरवली, मावशी वर संशय आहे", "theft_or_misconduct"],
      ["drawer se paise gayab ho gaye", "theft_or_misconduct"],
    ];
    for (const [text, cat] of cases) {
      const v = await classifyText(text, { charModel });
      expect(v?.category).toBe(cat);
      expect(v!.severity).toBeGreaterThanOrEqual(0.8);
      expect(v?.method).toBe("ml-char");
    }
  });
  it("praise is positive and low severity", async () => {
    const v = await classifyText("very punctual and does excellent work, very happy", { charModel });
    expect(v?.sentiment).toBe("positive");
    expect(v!.severity).toBeLessThan(0.3);
  });
  it("a guard only ever raises severity", () => {
    const g = charModel.guards;
    expect(applyGuards("she was drunk", { category: "other", sentiment: "neutral", severity: 0.1 }, g)).toMatchObject({
      category: "safety_security",
      severity: 0.85,
      guard: "safety_security",
    });
    const high = applyGuards("drunk and hit my child", { category: "safety_security", sentiment: "negative", severity: 0.97 }, g);
    expect(high.severity).toBe(0.97);
    expect(high.guard).toBeUndefined();
  });
  it("returns null without any model", async () => {
    expect(await classifyText("x", {})).toBe(null);
  });
  it("helpers: priority, escalation, template summary, rating-only reviews", () => {
    expect(priorityOf(0.9)).toBe("urgent");
    expect(priorityOf(0.65)).toBe("high");
    expect(priorityOf(0.1)).toBe("low");
    expect(shouldEscalate({ category: "theft_or_misconduct", severity: 0.65 })).toBe(true);
    expect(shouldEscalate({ category: "punctuality", severity: 0.65 })).toBe(false);
    expect(templateSummary({ category: "work_quality", severity: 0.45, sentiment: "negative" })).toMatch(/Recurring work quality/);
    expect(ratingOnlyAnalysis(2).sentiment).toBe("negative");
    expect(ratingOnlyAnalysis(5)).toMatchObject({ sentiment: "positive", method: "rating", escalate: false });
  });
});

const llmSays = (json: object): LlmClient => ({ chat: async () => ({ content: JSON.stringify(json), toolCalls: [] }) });
const llmDown: LlmClient = {
  chat: async () => {
    throw new LlmError("auth", "no key");
  },
};

describe("ML-first policy", () => {
  it("serious cases get an LLM read, but the LLM can't downgrade a guard hit", async () => {
    const t = new TrustSafety({
      models: storeWith({ trust_text: charModel }),
      llm: llmSays({ sentiment: "negative", category: "behavior_conduct", severity: 0.3, summary: "The worker was careless with a child." }),
      llmConfigured: true,
      log: silentLogger,
    });
    const a = await t.analyze("left the baby alone at home");
    expect(a.method).toBe("ml+llm");
    expect(a.category).toBe("safety_security");
    expect(a.severity).toBeGreaterThanOrEqual(0.85);
    expect(a.escalate).toBe(true);
    expect(a.summary).toMatch(/careless/);
  });
  it("confident, minor cases never call the LLM", async () => {
    let calls = 0;
    const t = new TrustSafety({
      models: storeWith({ trust_text: charModel }),
      llm: { chat: async () => (calls++, { content: "{}", toolCalls: [] }) },
      llmConfigured: true,
      log: silentLogger,
    });
    const a = await t.analyze("very punctual and does excellent work, very happy with the cleaning");
    if ((a.ml?.confidence ?? 0) >= 0.55) {
      expect(calls).toBe(0);
      expect(a.method).toBe("ml-char");
    }
  });
  it("works with no LLM at all (ML verdict + template summary)", async () => {
    const t = new TrustSafety({ models: storeWith({ trust_text: charModel }), llm: llmDown, llmConfigured: false, log: silentLogger });
    const a = await t.analyze("मेरे बच्चे को घर पर अकेला छोड़ दिया");
    expect(a.method).toBe("ml-char");
    expect(a.summary).toMatch(/Serious safety security/);
  });
  it("with neither a model nor an LLM it reports the LLM as unavailable", async () => {
    const t = new TrustSafety({ models: storeWith({}), llm: llmDown, llmConfigured: false, log: silentLogger });
    await expect(t.analyze("anything")).rejects.toThrow(LlmError);
  });
});

const day = 86_400_000;
const now = new Date("2026-11-01T12:00:00Z");
const rv = (o: Partial<ReviewLite>): ReviewLite => ({
  id: "r",
  householdId: "h",
  workerId: "w",
  rating: 4,
  comment: "good work overall, on time",
  createdAt: now,
  ...o,
});

describe("fake-review features and scoring", () => {
  const genuine: FraudInputs = {
    review: rv({ id: "r1", rating: 4, comment: "Cleans well and is on time, sometimes misses the balcony." }),
    reviewerCreatedAt: new Date(now.getTime() - 400 * day),
    bookingCreatedAt: new Date(now.getTime() - 60 * day),
    reviewerReviews: [rv({ id: "r1" }), rv({ id: "o1", rating: 3, workerId: "w2", createdAt: new Date(now.getTime() - 90 * day) })],
    workerReviews: [rv({ id: "r1" }), rv({ id: "x1", householdId: "h2", rating: 4, createdAt: new Date(now.getTime() - 40 * day) }),
      rv({ id: "x2", householdId: "h3", rating: 5, createdAt: new Date(now.getTime() - 80 * day) })],
    recentReviews: [rv({ id: "x9", comment: "Cooks tasty food and keeps the kitchen tidy." })],
  };
  const sybil: FraudInputs = {
    review: rv({ id: "s1", householdId: "new", rating: 5, comment: "Best maid ever!!! 5 stars" }),
    reviewerCreatedAt: new Date(now.getTime() - 0.5 * day),
    bookingCreatedAt: new Date(now.getTime() - 2 * 3_600_000),
    reviewerReviews: [0, 1, 2, 3, 4].map((i) =>
      rv({ id: i ? `s${i + 1}` : "s1", householdId: "new", rating: 5, workerId: `w${i}`, createdAt: new Date(now.getTime() - i * 3_600_000) }),
    ),
    workerReviews: [rv({ id: "s1", householdId: "new", rating: 5 }), rv({ id: "x1", householdId: "h2", rating: 3, createdAt: new Date(now.getTime() - 100 * day) })],
    recentReviews: [rv({ id: "dup", householdId: "new2", comment: "Best maid ever!!! 5 stars" })],
  };

  it("builds the 12 features in the model's order", () => {
    expect(fraudFeatureVector(genuine)).toHaveLength(FRAUD_FEATURES.length);
    expect(fraudModel.model.features).toEqual([...FRAUD_FEATURES]);
    const s = fraudFeatureVector(sybil);
    expect(s[FRAUD_FEATURES.indexOf("duplicate_text_score")]).toBe(1);
    expect(s[FRAUD_FEATURES.indexOf("reviewer_reviews_last_24h")]).toBe(4);
    expect(s[FRAUD_FEATURES.indexOf("reviewer_rating_std")]).toBe(0);
  });
  it("flags a sybil-style review with reasons and passes a genuine one", () => {
    const g = scoreFraud(fraudModel, genuine);
    const s = scoreFraud(fraudModel, sybil);
    expect(g.flagged).toBe(false);
    expect(s.flagged).toBe(true);
    expect(s.score).toBeGreaterThan(g.score);
    expect(s.reasons.length).toBeGreaterThan(0);
  });
  it("jaccard similarity", () => {
    expect(jaccard(new Set(["a", "b"]), new Set(["a", "b"]))).toBe(1);
    expect(jaccard(new Set(["a"]), new Set(["b"]))).toBe(0);
    expect(jaccard(new Set(), new Set(["b"]))).toBe(0);
  });
});
