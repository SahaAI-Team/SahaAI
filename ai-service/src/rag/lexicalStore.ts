import type { Logger } from "../infra/logger.js";
import { silentLogger } from "../infra/logger.js";
import { KnowledgeDocModel, WorkerProfileModel } from "../models/index.js";
import { Bm25Index } from "./bm25.js";
import { workerEmbeddingText } from "./indexing.js";
import { toKnowledgeHit, toWorkerHit, userLookup } from "./mongoVectorStore.js";
import type { KnowledgeHit, LexicalSearch, WorkerHit } from "./retriever.js";

/** BM25 scores are unbounded; squash to 0..1 relative to the best hit of the query. */
const normalise = <T extends { similarity: number }>(hits: { score: number; item: T }[]) => {
  const top = hits[0]?.score || 1;
  return hits.map((h) => ({ ...h.item, similarity: h.score / top }));
};

/** Name + skills + bio + city/area: what a household types when searching for a person. */
const workerText = (w: WorkerHit) =>
  [w.fullName, workerEmbeddingText({ service_type: w.serviceType, skills: w.skills, bio: w.bio, city: w.city, area: w.area })]
    .filter(Boolean)
    .join(". ");

/**
 * In-process BM25 over MongoDB. Each AI-service replica keeps its own copy and rebuilds it
 * when it is older than `ttlMs` (and right after startup indexing), so replicas behind the
 * load balancer stay consistent without shared state. Fine for tens of thousands of docs;
 * past that, swap in Atlas Search ($search) behind the same LexicalSearch interface.
 */
export class MongoLexicalStore implements LexicalSearch {
  private workers = new Bm25Index<WorkerHit>();
  private knowledge = new Bm25Index<KnowledgeHit>();
  private builtAt = 0;
  private building?: Promise<void>;

  constructor(
    private log: Logger = silentLogger,
    private ttlMs = 60_000,
  ) {}

  get stats() {
    return { workers: this.workers.size, knowledge: this.knowledge.size, builtAt: this.builtAt || null };
  }

  /** Rebuilds both indexes from the database. Concurrent callers share one rebuild. */
  refresh() {
    this.building ??= (async () => {
      try {
        const [workerDocs, knowledgeDocs] = await Promise.all([
          WorkerProfileModel.aggregate([{ $project: { embedding: 0 } }, userLookup]),
          KnowledgeDocModel.find().lean(),
        ]);
        const workers = new Bm25Index<WorkerHit>();
        for (const d of workerDocs) {
          const hit = toWorkerHit(d);
          workers.add(hit.id, workerText(hit), hit);
        }
        const knowledge = new Bm25Index<KnowledgeHit>();
        for (const d of knowledgeDocs) {
          const hit = toKnowledgeHit(d);
          knowledge.add(hit.id, `${hit.title}. ${hit.title}. ${hit.content}`, hit); // title counts double
        }
        this.workers = workers;
        this.knowledge = knowledge;
        this.builtAt = Date.now();
        this.log.info("BM25 index rebuilt", this.stats);
      } catch (err) {
        this.log.error("BM25 index rebuild failed", { err: String(err) });
      } finally {
        this.building = undefined;
      }
    })();
    return this.building;
  }

  private async fresh() {
    if (!this.builtAt) await this.refresh();
    else if (Date.now() - this.builtAt > this.ttlMs) void this.refresh(); // serve the current copy meanwhile
  }

  async searchWorkers(query: string, o: { serviceType?: string; limit: number }) {
    await this.fresh();
    const hits = this.workers.search(query, o.limit, (w) => !o.serviceType || w.serviceType === o.serviceType);
    return normalise(hits);
  }

  async searchKnowledge(query: string, o: { limit: number }) {
    await this.fresh();
    return normalise(this.knowledge.search(query, o.limit));
  }
}
