/**
 * Step 2 of the trust & safety training pipeline (see ml/README.md):
 * embeds ml/data/texts.jsonl with the SAME multilingual model the service uses at runtime,
 * so the embedding-based classifier sees identical vectors in training and in production.
 *
 *   npm run ml:embed-texts            # writes ml/data/text_embeddings.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { DEFAULT_EMBEDDING_MODEL, MiniLmEmbedder } from "../src/infra/embedder.js";

const model = process.env.EMBEDDING_MODEL || DEFAULT_EMBEDDING_MODEL;
const input = new URL("../../ml/data/texts.jsonl", import.meta.url);
const output = new URL("../../ml/data/text_embeddings.json", import.meta.url);

const texts = readFileSync(input, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => (JSON.parse(l) as { text: string }).text);
const embedder = new MiniLmEmbedder(model);
const vectors: number[][] = [];
const t0 = Date.now();
for (const [i, t] of texts.entries()) {
  vectors.push((await embedder.embed(t)).map((v) => Math.round(v * 1e5) / 1e5));
  if ((i + 1) % 500 === 0) console.log(`${i + 1}/${texts.length} (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}
writeFileSync(output, JSON.stringify({ model, vectors }));
console.log(`wrote ${vectors.length} vectors (${model}) to ml/data/text_embeddings.json`);
