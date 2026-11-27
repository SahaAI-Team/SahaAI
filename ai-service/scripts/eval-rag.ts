/**
 * Offline RAG evaluation: BM25 vs vector vs hybrid (RRF) on the FAQ, in four languages.
 * No database needed: it indexes the built-in KNOWLEDGE_DOCS in memory.
 *
 *   npm run eval:rag                              # all modes, multilingual embedding model
 *   npm run eval:rag -- --modes=lexical           # BM25 only (no model download)
 *   npm run eval:rag -- --model=Xenova/all-MiniLM-L6-v2   # compare the old English-only model
 *
 * Prints Recall@1/3/5, MRR and nDCG@5 per mode and per query language, and writes
 * eval/results-rag.json for the report.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { MiniLmEmbedder, DEFAULT_EMBEDDING_MODEL } from "../src/infra/embedder.js";
import { Bm25Index } from "../src/rag/bm25.js";
import { metricsFromRanks, rankOf, type EvalQuery } from "../src/rag/evaluate.js";
import { knowledgeEmbeddingText } from "../src/rag/indexing.js";
import { KNOWLEDGE_DOCS } from "../src/rag/knowledgeDocs.js";
import { cosine01 } from "../src/rag/mongoVectorStore.js";
import { fuseHits } from "../src/rag/retriever.js";

const arg = (name: string, dflt: string) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=") ?? dflt;
const modes = arg("modes", "lexical,vector,hybrid").split(",");
const model = arg("model", DEFAULT_EMBEDDING_MODEL);
const K = 20;

const { queries } = JSON.parse(readFileSync(new URL("../eval/rag-queries.json", import.meta.url), "utf8")) as {
  queries: EvalQuery[];
};
const docs = KNOWLEDGE_DOCS.map((d, i) => ({ id: String(i), ...d }));

type Hit = { id: string; key: string; similarity: number };
const bm25 = new Bm25Index<Hit>();
for (const d of docs) bm25.add(d.id, `${d.title}. ${d.title}. ${d.content}`, { id: d.id, key: d.key, similarity: 0 });
const lexicalSearch = (q: string): Hit[] => bm25.search(q, K).map((h) => ({ ...h.item, similarity: h.score }));

let vectorSearch: ((q: string) => Promise<Hit[]>) | null = null;
if (modes.some((m) => m !== "lexical")) {
  const embedder = new MiniLmEmbedder(model);
  console.log(`embedding ${docs.length} docs with ${model} …`);
  const vectors = await Promise.all(docs.map((d) => embedder.embed(knowledgeEmbeddingText(d))));
  vectorSearch = async (q) => {
    const v = await embedder.embed(q);
    return docs
      .map((d, i) => ({ id: d.id, key: d.key, similarity: cosine01(v, vectors[i]!) }))
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, K);
  };
}

const run = async (mode: string, q: string): Promise<Hit[]> => {
  if (mode === "lexical") return lexicalSearch(q);
  const v = await vectorSearch!(q);
  return mode === "vector" ? v : fuseHits([v, lexicalSearch(q)]);
};

const results: Record<string, unknown> = { model, queries: queries.length, modes: {} };
const pct = (x: number) => `${(100 * x).toFixed(1)}%`.padStart(7);
console.log(`\n${"mode".padEnd(8)} ${"lang".padEnd(9)}   n   R@1     R@3     R@5     MRR   nDCG@5`);
for (const mode of modes) {
  const ranks: { lang: string; rank: number | null; q: string }[] = [];
  for (const q of queries) {
    const hits = await run(mode, q.q);
    ranks.push({ lang: q.lang, q: q.q, rank: rankOf(hits.map((h) => h.key), q.key) });
  }
  const groups = ["all", ...new Set(queries.map((q) => q.lang))];
  const byLang: Record<string, ReturnType<typeof metricsFromRanks>> = {};
  for (const g of groups) {
    const m = metricsFromRanks(ranks.filter((r) => g === "all" || r.lang === g).map((r) => r.rank));
    byLang[g] = m;
    console.log(
      `${mode.padEnd(8)} ${g.padEnd(9)} ${String(m.n).padStart(3)} ${pct(m.recall1)} ${pct(m.recall3)} ${pct(m.recall5)}  ${m.mrr.toFixed(3)}  ${m.ndcg5.toFixed(3)}`,
    );
  }
  (results.modes as Record<string, unknown>)[mode] = {
    metrics: byLang,
    misses: ranks.filter((r) => r.rank === null || r.rank > 3),
  };
}
writeFileSync(new URL("../eval/results-rag.json", import.meta.url), JSON.stringify(results, null, 2));
console.log("\nwrote eval/results-rag.json");
