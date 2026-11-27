import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  charWbNgrams,
  gbdtContributions,
  gbdtProba,
  predictProba,
  predictValue,
  tfidfTransform,
  type GbdtSpec,
  type LinearSpec,
  type TfidfSpec,
} from "../../src/ml/runtime.js";

const load = (name: string) => {
  const p = new URL(`../../models/${name}`, import.meta.url);
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
};

describe("char_wb n-grams (sklearn parity)", () => {
  it("pads words and counts short words once", () => {
    // sklearn: TfidfVectorizer(analyzer="char_wb", ngram_range=(2,3)).build_analyzer()("ab  c")
    expect(charWbNgrams("ab  c", [2, 3])).toEqual([" a", "ab", "b ", " ab", "ab ", " c", "c ", " c "]);
  });
  it("splits Devanagari by code point", () => {
    expect(charWbNgrams("घर", [2, 2])).toEqual([" घ", "घर", "र "]);
  });
});

const text = load("trust_text.json");
describe("exported text model reproduces sklearn", () => {
  it.each((text?.checks ?? []) as { text: string; category_proba: number[]; sentiment_proba: number[]; severity_raw: number }[])(
    "%#",
    (c) => {
      const x = tfidfTransform(text.vectorizer as TfidfSpec, c.text);
      const cat = predictProba(text.heads.category as LinearSpec, x);
      const sent = predictProba(text.heads.sentiment as LinearSpec, x);
      cat.forEach((p, i) => expect(p).toBeCloseTo(c.category_proba[i]!, 6));
      sent.forEach((p, i) => expect(p).toBeCloseTo(c.sentiment_proba[i]!, 6));
      expect(predictValue(text.heads.severity as LinearSpec, x)).toBeCloseTo(c.severity_raw, 6);
    },
  );
});

const embed = load("trust_text_embed.json");
describe("exported embedding text model reproduces sklearn", () => {
  it.each((embed?.checks ?? []) as { x: number[]; category_proba: number[]; severity_raw: number }[])("%#", (c) => {
    predictProba(embed.heads.category as LinearSpec, c.x).forEach((p, i) => expect(p).toBeCloseTo(c.category_proba[i]!, 6));
    expect(predictValue(embed.heads.severity as LinearSpec, c.x)).toBeCloseTo(c.severity_raw, 6);
  });
});

const fraud = load("trust_fraud.json");
describe("exported fraud GBDT reproduces sklearn", () => {
  it.each((fraud?.checks ?? []) as { x: number[]; p: number }[])("%#", (c) => {
    expect(gbdtProba(fraud.model as GbdtSpec, c.x)).toBeCloseTo(c.p, 9);
  });
  it("contributions sum to the log-odds minus the bias", () => {
    if (!fraud) return;
    const spec = fraud.model as GbdtSpec;
    const x = fraud.checks[0].x as number[];
    const p = gbdtProba(spec, x);
    const bias = spec.init + spec.learning_rate * spec.trees.reduce((s, t) => s + t.value[0]!, 0);
    const sum = Object.values(gbdtContributions(spec, x)).reduce((a, b) => a + b, 0);
    expect(bias + sum).toBeCloseTo(Math.log(p / (1 - p)), 6);
  });
});
