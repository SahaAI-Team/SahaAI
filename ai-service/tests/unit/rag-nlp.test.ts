import { describe, expect, it } from "vitest";
import { analysisSchema, SEVERITY_RUBRIC } from "../../src/nlp/schema.js";
import { sharesVerbatimRun } from "../../src/nlp/analyzer.js";
import { computeReliability } from "../../src/reliability/recompute.js";
import { RECENCY_HALF_LIFE_DAYS, rerank, rerankScore } from "../../src/rag/rerank.js";
import { matchesAvailability, Retriever } from "../../src/rag/retriever.js";
import { FakeStore, fakeEmbedder, workerHit } from "../helpers.js";

const now = new Date("2026-01-01T00:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);

describe("rerank", () => {
  it("prefers a more reliable worker at equal similarity", () => {
    const [top] = rerank(
      [
        { id: "low", similarity: 0.8, reliabilityScore: 30, updatedAt: now },
        { id: "high", similarity: 0.8, reliabilityScore: 95, updatedAt: now },
      ],
      2,
      
      now,
    );
    expect(top!.id).toBe("high");
  });
  it("lets reliability outweigh a small similarity gap", () => {
    const [top] = rerank(
      [
        { id: "sim", similarity: 0.85, reliabilityScore: 20, updatedAt: now },
        { id: "rel", similarity: 0.8, reliabilityScore: 95, updatedAt: now },
      ],
      2,
      now,
    );
    expect(top!.id).toBe("rel");
  });
  it("decays recency by half every half-life", () => {
    const fresh = rerankScore({ similarity: 0.5, reliabilityScore: 50, updatedAt: now }, now);
    const old = rerankScore({ similarity: 0.5, reliabilityScore: 50, updatedAt: daysAgo(RECENCY_HALF_LIFE_DAYS) }, now);
    expect(fresh - old).toBeCloseTo(0.15 * 0.5, 5);
  });
  it("scores documents without a reliability signal on a 0..1 scale", () => {
    expect(rerankScore({ similarity: 1, updatedAt: now }, now)).toBeCloseTo(1, 5);
  });
  it("clamps out-of-range inputs and returns only top-k", () => {
    const s = rerankScore({ similarity: 5, reliabilityScore: 500, updatedAt: now }, now);
    expect(s).toBeLessThanOrEqual(1);
    expect(rerank([1, 2, 3].map((n) => ({ similarity: n / 10, updatedAt: now })), 2, now)).toHaveLength(2);
  });
});

describe("eligibility filtering", () => {
  it("matches availability shapes", () => {
    expect(matchesAvailability({ monday: ["Morning"] }, { day: "monday", slot: "morning" })).toBe(true);
    expect(matchesAvailability({ monday: ["evening"] }, { day: "monday", slot: "morning" })).toBe(false);
    expect(matchesAvailability({ monday: true }, { day: "monday" })).toBe(true);
    expect(matchesAvailability({}, { day: "monday" })).toBe(false);
    expect(matchesAvailability(null, { day: "monday" })).toBe(false);
  });

  it("filters by service type, city (case-insensitive) and availability, then ranks", async () => {
    const store = new FakeStore([
      workerHit({ id: "ok", userId: "1".repeat(24), city: "bengaluru", reliabilityScore: 90 }),
      workerHit({ id: "wrong-city", city: "Mumbai" }),
      workerHit({ id: "wrong-type", serviceType: "cook" }),
      workerHit({ id: "busy", availability: { tuesday: true } }),
      workerHit({ id: "ok2", userId: "2".repeat(24), reliabilityScore: 10 }),
    ]);
    const r = new Retriever(fakeEmbedder, store, () => now);
    const res = await r.retrieveWorkers({
      target: "workers",
      query: "morning maid",
      k: 5,
      filters: { serviceType: "maid", city: "Bengaluru", availability: { day: "monday", slot: "morning" } },
    });
    expect(res.map((x) => x.id)).toEqual(["ok", "ok2"]);
  });
});

describe("NLP schema", () => {
  const valid = { sentiment: "negative", category: "punctuality", severity: 0.3, summary: "Often arrives late." };
  it("accepts a valid payload", () => expect(analysisSchema.safeParse(valid).success).toBe(true));
  it.each([
    ["bad sentiment", { ...valid, sentiment: "angry" }],
    ["bad category", { ...valid, category: "vibes" }],
    ["severity > 1", { ...valid, severity: 1.5 }],
    ["severity < 0", { ...valid, severity: -0.1 }],
    ["severity as string", { ...valid, severity: "high" }],
    ["empty summary", { ...valid, summary: " " }],
    ["extra keys", { ...valid, extra: 1 }],
    ["missing key", { sentiment: "negative" }],
  ])("rejects %s", (_n, payload) => expect(analysisSchema.safeParse(payload).success).toBe(false));

  it("defines the severity rubric as a named constant covering the full 0-1 range", () => {
    expect(SEVERITY_RUBRIC).toMatch(/0\.0-0\.1/);
    expect(SEVERITY_RUBRIC).toMatch(/1\.0/);
  });
});

describe("paraphrase check", () => {
  const src = "The maid came two hours late every single day this week and was rude to my mother";
  it("flags copied runs of 6+ words", () => {
    expect(sharesVerbatimRun(src, "She came two hours late every single day.")).toBe(true);
  });
  it("accepts a genuine paraphrase", () => {
    expect(sharesVerbatimRun(src, "Worker was chronically tardy and disrespectful to an elderly relative.")).toBe(false);
  });
  it("flags a short review copied wholesale", () => {
    expect(sharesVerbatimRun("Very rude", "very rude!")).toBe(true);
  });
});

describe("reliability score", () => {
  it("is high for great ratings and no complaints", () => {
    expect(computeReliability({ avgRating: 5, negativeSeverities: [] })).toBe(100);
  });
  it("drops with severe negative feedback, and one serious incident is not averaged away", () => {
    const mild = computeReliability({ avgRating: 4.5, negativeSeverities: [0.2, 0.2, 0.2, 0.2] });
    const oneSerious = computeReliability({ avgRating: 4.5, negativeSeverities: [0.1, 0.1, 0.1, 0.9] });
    expect(oneSerious).toBeLessThan(mild);
  });
  it("stays within 0..100", () => {
    expect(computeReliability({ avgRating: 0, negativeSeverities: [1] })).toBeGreaterThanOrEqual(0);
    expect(computeReliability({ avgRating: 9, negativeSeverities: [] })).toBeLessThanOrEqual(100);
  });
});
