import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { gbdtProba, type GbdtSpec } from "../../src/ml/runtime.js";
import { RECO_FEATURES, recoFeatures, withExploration } from "../../src/recsys/features.js";
import { diversify, heuristicScore } from "../../src/recsys/recommender.js";

const model = JSON.parse(readFileSync(new URL("../../models/recommender.json", import.meta.url), "utf8"));

describe("recommender features match the Python training code", () => {
  it("model lists the same features in the same order", () => {
    expect(model.model.features).toEqual([...RECO_FEATURES]);
  });
  it.each(model.checks as any[])("check %#", (c) => {
    const x = recoFeatures(c.household, c.worker, c.cooc, c.pos_count);
    x.forEach((v, i) => expect(v).toBeCloseTo(c.features[i], 9));
    expect(gbdtProba(model.model as GbdtSpec, x)).toBeCloseTo(c.p, 9);
  });
});

describe("ranking helpers", () => {
  it("exploration guarantees slots for the best new workers, keeping score order", () => {
    const scores = [0.9, 0.8, 0.7, 0.6, 0.5, 0.1, 0.05];
    const isNew = [false, false, false, false, false, true, true];
    expect(withExploration(scores, isNew, 4, 2)).toEqual([0, 1, 5, 6]);
    expect(withExploration(scores, isNew.map(() => false), 3, 2)).toEqual([0, 1, 2]);
  });
  it("diversify caps one service type and back-fills", () => {
    const items = ["maid", "maid", "maid", "cook", "maid"].map((s, i) => ({ id: i, service_type: s }));
    expect(diversify(items, 4, 2).map((i) => i.id)).toEqual([0, 1, 3, 2]);
  });
  it("heuristic fallback prefers a matching, well-rated worker", () => {
    const base: Record<string, number> = Object.fromEntries(RECO_FEATURES.map((f) => [f, 0.5]));
    const vec = (o: Record<string, number>) => RECO_FEATURES.map((f) => ({ ...base, ...o })[f]!);
    const good = vec({ service_affinity: 1, rating: 0.95, reliability: 0.9 });
    const bad = vec({ service_affinity: 0, rating: 0.4, reliability: 0.3 });
    expect(heuristicScore(good)).toBeGreaterThan(heuristicScore(bad));
  });
});
