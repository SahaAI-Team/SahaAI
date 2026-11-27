import { KnowledgeDocModel, WorkerProfileModel } from "../models/index.js";
import type { Logger } from "../infra/logger.js";
import { silentLogger } from "../infra/logger.js";
import type { KnowledgeHit, VectorStore, WorkerHit } from "./retriever.js";

export const WORKER_INDEX = "worker_embedding_idx";
export const KNOWLEDGE_INDEX = "knowledge_embedding_idx";

type Raw = Record<string, any>;

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Cosine similarity mapped to 0..1, the same scale Atlas reports for cosine indexes. */
export const cosine01 = (a: number[], b: number[]): number => {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i]!;
    const y = b[i]!;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (!na || !nb) return 0;
  return (1 + dot / Math.sqrt(na * nb)) / 2;
};

export const toWorkerHit = (d: Raw): WorkerHit => ({
  id: String(d._id),
  userId: String(d.user_id),
  serviceType: d.service_type,
  skills: d.skills ?? [],
  bio: d.bio ?? null,
  city: d.city ?? null,
  area: d.area ?? null,
  hourlyRate: d.hourly_rate ?? null,
  experienceYears: d.experience_years ?? 0,
  availability: d.availability,
  reliabilityScore: d.reliability_score ?? 0,
  avgRating: d.avg_rating ?? 0,
  fullName: d.user?.[0]?.full_name ?? null,
  isVerified: d.is_verified ?? false,
  updatedAt: d.updated_at ?? d.created_at ?? new Date(0),
  similarity: d.similarity ?? 0,
});

export const toKnowledgeHit = (d: Raw): KnowledgeHit => ({
  id: String(d._id),
  key: d.key ?? undefined,
  lang: d.lang ?? "en",
  title: d.title,
  content: d.content,
  updatedAt: d.updated_at ?? d.created_at ?? new Date(0),
  similarity: d.similarity ?? 0,
});

export const userLookup = {
  $lookup: {
    from: "users", // main API's User collection; only the display name is read
    localField: "user_id",
    foreignField: "_id",
    pipeline: [{ $project: { full_name: 1 } }],
    as: "user",
  },
};

/**
 * Vector search over MongoDB.
 *
 * 1. Atlas Vector Search (`$vectorSearch`) when the cluster supports it and the index exists.
 * 2. Otherwise an exact in-process cosine search over the stored embeddings. This kicks in when
 *    `$vectorSearch` errors (local / self-hosted MongoDB, no Atlas Search) or returns nothing
 *    although embedded documents exist (index never created, wrong name, or still building).
 *    With a few thousand profiles this is fast enough and keeps RAG working everywhere.
 */
export class MongoVectorStore implements VectorStore {
  private atlas: { workers: boolean; knowledge: boolean } = { workers: true, knowledge: true };

  constructor(private log: Logger = silentLogger) {}

  /** Which backend each collection is currently using (shown on /health). */
  get mode() {
    return {
      workers: this.atlas.workers ? "atlas" : "local",
      knowledge: this.atlas.knowledge ? "atlas" : "local",
    } as const;
  }

  private disableAtlas(which: "workers" | "knowledge", why: string) {
    if (this.atlas[which]) {
      this.log.warn(`Atlas $vectorSearch unavailable for ${which}; using in-process vector search`, { why });
    }
    this.atlas[which] = false;
  }

  async searchWorkers(vector: number[], o: { serviceType?: string; city?: string; limit: number }) {
    const filter = o.serviceType ? { service_type: o.serviceType } : {};
    // City is free text ("Pune" vs "Pune, Maharashtra"), so it can't be an exact Atlas
    // pre-filter. Fetch a wider net in that case so the retriever's city check has enough to keep.
    const limit = o.city ? Math.max(o.limit, 500) : o.limit;
    if (this.atlas.workers) {
      try {
        const docs: Raw[] = await WorkerProfileModel.aggregate([
          {
            $vectorSearch: {
              index: WORKER_INDEX,
              path: "embedding",
              queryVector: vector,
              numCandidates: Math.min(Math.max(limit * 5, 200), 10_000),
              limit,
              ...(o.serviceType ? { filter } : {}),
            },
          },
          { $addFields: { similarity: { $meta: "vectorSearchScore" } } },
          userLookup,
          { $project: { embedding: 0 } },
        ]);
        if (docs.length || !(await this.hasEmbedded("workers", filter))) return docs.map(toWorkerHit);
        this.disableAtlas("workers", `index "${WORKER_INDEX}" returned no results`);
      } catch (err) {
        this.disableAtlas("workers", String((err as Error)?.message ?? err));
      }
    }
    const cityWord = o.city?.split(",")[0]?.trim(); // "Pune, Maharashtra" -> "Pune"
    const cityMatch = cityWord ? { city: { $regex: escapeRegex(cityWord), $options: "i" } } : {};
    return this.localWorkers(vector, { ...filter, ...cityMatch }, o.limit);
  }

  async searchKnowledge(vector: number[], o: { limit: number }) {
    if (this.atlas.knowledge) {
      try {
        const docs: Raw[] = await KnowledgeDocModel.aggregate([
          {
            $vectorSearch: {
              index: KNOWLEDGE_INDEX,
              path: "embedding",
              queryVector: vector,
              numCandidates: Math.min(Math.max(o.limit * 10, 100), 10_000),
              limit: o.limit,
            },
          },
          { $addFields: { similarity: { $meta: "vectorSearchScore" } } },
          { $project: { embedding: 0 } },
        ]);
        if (docs.length || !(await this.hasEmbedded("knowledge", {}))) return docs.map(toKnowledgeHit);
        this.disableAtlas("knowledge", `index "${KNOWLEDGE_INDEX}" returned no results`);
      } catch (err) {
        this.disableAtlas("knowledge", String((err as Error)?.message ?? err));
      }
    }
    return this.localKnowledge(vector, o.limit);
  }

  private async hasEmbedded(which: "workers" | "knowledge", filter: Raw) {
    const model = which === "workers" ? WorkerProfileModel : KnowledgeDocModel;
    return (
      (await (model as typeof KnowledgeDocModel).countDocuments({ ...filter, "embedding.0": { $exists: true } })) > 0
    );
  }

  private async localWorkers(vector: number[], filter: Raw, limit: number) {
    const docs: Raw[] = await WorkerProfileModel.aggregate([
      { $match: { ...filter, "embedding.0": { $exists: true } } },
      userLookup,
    ]);
    return docs
      .map((d): Raw => ({ ...d, similarity: cosine01(vector, d.embedding ?? []) }))
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, limit)
      .map(({ embedding: _e, ...d }) => toWorkerHit(d));
  }

  private async localKnowledge(vector: number[], limit: number) {
    const docs: Raw[] = await KnowledgeDocModel.aggregate([{ $match: { "embedding.0": { $exists: true } } }]);
    return docs
      .map((d): Raw => ({ ...d, similarity: cosine01(vector, d.embedding ?? []) }))
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, limit)
      .map(({ embedding: _e, ...d }) => toKnowledgeHit(d));
  }
}
