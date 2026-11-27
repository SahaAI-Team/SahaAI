import { describe, expect, it } from "vitest";
import { Bm25Index, reciprocalRankFusion, tokenize } from "../../src/rag/bm25.js";
import { metricsFromRanks, rankOf } from "../../src/rag/evaluate.js";
import { KNOWLEDGE_DOCS, KNOWLEDGE_LANGS } from "../../src/rag/knowledgeDocs.js";
import {
  fuseHits,
  preferLanguage,
  Retriever,
  type KnowledgeHit,
  type LexicalSearch,
  type VectorStore,
  type WorkerHit,
} from "../../src/rag/retriever.js";

const kh = (o: Partial<KnowledgeHit>): KnowledgeHit => ({
  id: "x",
  title: "t",
  content: "c",
  updatedAt: new Date(),
  similarity: 0.5,
  ...o,
});

describe("BM25 tokenizer", () => {
  it("keeps Devanagari words with their vowel signs and drops stopwords", () => {
    expect(tokenize("मालिक घर पर नहीं थे")).toEqual(["मालिक", "घर"]);
    expect(tokenize("हजेरी कोण लावतो?")).toEqual(["हजेरी", "कोण", "लावतो"]);
  });
  it("lowercases, strips punctuation and lightly stems English", () => {
    expect(tokenize("Bookings, Cleaning & the CANCELLED one!")).toEqual(["booking", "clean", "cancell", "one"]);
  });
});

describe("BM25 index", () => {
  const idx = new Bm25Index<{ id: string }>();
  idx.add("a", "hourly booking billed at the hourly rate", { id: "a" });
  idx.add("b", "attendance is marked by the owner", { id: "b" });
  idx.add("c", "हाज़िरी सिर्फ़ मालिक लगा सकता है", { id: "c" });

  it("ranks the matching document first", () => {
    expect(idx.search("how is hourly booking priced", 3)[0]?.id).toBe("a");
    expect(idx.search("who marks attendance", 3)[0]?.id).toBe("b");
    expect(idx.search("हाज़िरी कौन लगाता है", 3)[0]?.id).toBe("c");
  });
  it("returns nothing for unknown words, and supports filters and removal", () => {
    expect(idx.search("zzz qqq", 3)).toEqual([]);
    expect(idx.search("hourly", 3, (d) => d.id !== "a")).toEqual([]);
    idx.remove("a");
    expect(idx.size).toBe(2);
    expect(idx.search("hourly", 3)).toEqual([]);
  });
  it("re-adding a document replaces it instead of double counting", () => {
    const i2 = new Bm25Index<{ id: string }>();
    i2.add("a", "cook", { id: "a" });
    i2.add("a", "driver", { id: "a" });
    expect(i2.size).toBe(1);
    expect(i2.search("cook", 1)).toEqual([]);
  });
});

describe("reciprocal rank fusion", () => {
  it("rewards items ranked well by both lists, normalised to 0..1", () => {
    const fused = reciprocalRankFusion([{ ids: ["a", "b", "c"] }, { ids: ["b", "a", "d"] }]);
    expect(fused.slice(0, 2).map((f) => f.id).sort()).toEqual(["a", "b"]);
    expect(fused[0]!.score).toBeLessThan(1);
    expect(fused.at(-1)!.score).toBeGreaterThan(0);
    expect(reciprocalRankFusion([{ ids: ["a"] }, { ids: ["a"] }])[0]!.score).toBeCloseTo(1, 10);
  });
  it("fuseHits keeps one item per id with the fused score as similarity", () => {
    const out = fuseHits([[kh({ id: "1" }), kh({ id: "2" })], [kh({ id: "2" }), kh({ id: "3" })]]);
    expect(out.map((h) => h.id)).toEqual(["2", "1", "3"]);
    expect(out.every((h) => h.similarity > 0 && h.similarity <= 1)).toBe(true);
  });
});

describe("language preference", () => {
  it("keeps one translation per doc, preferring the user's language", () => {
    const hits = [
      kh({ id: "en1", key: "k1", lang: "en", similarity: 0.9 }),
      kh({ id: "hand", similarity: 0.8 }),
      kh({ id: "hi1", key: "k1", lang: "hi", similarity: 0.7 }),
      kh({ id: "mr2", key: "k2", lang: "mr", similarity: 0.6 }),
    ];
    expect(preferLanguage(hits, "hi").map((h) => h.id)).toEqual(["hi1", "hand", "mr2"]);
    expect(preferLanguage(hits, "hi")[0]!.similarity).toBe(0.9); // keeps the better rank
    expect(preferLanguage(hits).map((h) => h.id)).toEqual(["en1", "hand", "mr2"]);
  });
});

describe("hybrid retriever", () => {
  const embedder = { dimensions: 3, embed: async () => [1, 0, 0] };
  const failingEmbedder = {
    dimensions: 3,
    embed: async () => {
      throw new Error("model download failed");
    },
  };
  const docs = [kh({ id: "v", key: "kv", similarity: 0.9 }), kh({ id: "both", key: "kb", similarity: 0.8 })];
  const store: VectorStore = { searchWorkers: async () => [], searchKnowledge: async () => docs };
  const lexical: LexicalSearch = {
    searchWorkers: async () => [] as WorkerHit[],
    searchKnowledge: async () => [kh({ id: "both", key: "kb", similarity: 1 }), kh({ id: "l", key: "kl", similarity: 0.4 })],
  };
  const req = { target: "knowledge" as const, query: "q", k: 3, filters: {} };

  it("fuses both lists (an item found by both ranks first)", async () => {
    const r = new Retriever(embedder, store, undefined, { lexical });
    const out = await r.retrieveKnowledge(req);
    expect(out[0]!.id).toBe("both");
    expect(out.map((h) => h.id).sort()).toEqual(["both", "l", "v"]);
  });

  it("falls back to BM25 when the embedding model is unavailable, and reports it", async () => {
    const errors: unknown[] = [];
    const r = new Retriever(failingEmbedder, store, undefined, { lexical, onVectorError: (e) => errors.push(e) });
    const out = await r.retrieveKnowledge(req);
    expect(out.map((h) => h.id)).toEqual(["both", "l"]);
    expect(errors).toHaveLength(1);
  });

  it("vector and lexical modes use only their own list", async () => {
    const v = await new Retriever(embedder, store, undefined, { lexical, mode: "vector" }).retrieveKnowledge(req);
    expect(v.map((h) => h.id).sort()).toEqual(["both", "v"]);
    const l = await new Retriever(failingEmbedder, store, undefined, { lexical, mode: "lexical" }).retrieveKnowledge(req);
    expect(l.map((h) => h.id)).toEqual(["both", "l"]);
  });
});

describe("knowledge base and metrics", () => {
  it("every FAQ entry exists in English, Hindi and Marathi", () => {
    const keys = [...new Set(KNOWLEDGE_DOCS.map((d) => d.key))];
    expect(KNOWLEDGE_DOCS).toHaveLength(keys.length * KNOWLEDGE_LANGS.length);
    for (const d of KNOWLEDGE_DOCS) expect(d.content.length).toBeGreaterThan(80);
  });
  it("rank and metric helpers", () => {
    expect(rankOf(["a", "a", "b", "c"], "c")).toBe(3);
    expect(rankOf(["a"], "z")).toBe(null);
    const m = metricsFromRanks([1, 2, null, 4]);
    expect(m.recall1).toBe(0.25);
    expect(m.recall3).toBe(0.5);
    expect(m.mrr).toBeCloseTo((1 + 0.5 + 0.25) / 4, 10);
  });
});
