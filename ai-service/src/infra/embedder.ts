export interface Embedder {
  readonly dimensions: number;
  /** Model id; stored next to every vector so a model change triggers re-embedding. */
  readonly model?: string;
  embed(text: string): Promise<number[]>;
}

type Extractor = (t: string, o: object) => Promise<{ data: Float32Array }>;

/**
 * Local, free sentence embeddings via transformers.js (runs on CPU, no API key).
 * Default: paraphrase-multilingual-MiniLM-L12-v2 -> 384 dims, L2-normalised, trained on
 * 50+ languages incl. Hindi and Marathi, so a Hindi question matches an English or
 * Marathi document. Same 384 dims as the old English-only all-MiniLM-L6-v2, so the
 * Atlas vector indexes don't change.
 */
export const DEFAULT_EMBEDDING_MODEL = "Xenova/paraphrase-multilingual-MiniLM-L12-v2";

export class MiniLmEmbedder implements Embedder {
  readonly dimensions = 384;
  private pipe?: Promise<Extractor>;
  constructor(readonly model = DEFAULT_EMBEDDING_MODEL) {}

  async embed(text: string) {
    this.pipe ??= import("@huggingface/transformers").then(
      (m) => m.pipeline("feature-extraction", this.model) as unknown as Extractor,
    );
    const run = await this.pipe;
    const out = await run(text, { pooling: "mean", normalize: true });
    return Array.from(out.data);
  }
}
