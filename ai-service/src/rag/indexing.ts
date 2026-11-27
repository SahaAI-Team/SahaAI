import type { Embedder } from "../infra/embedder.js";
import type { Logger } from "../infra/logger.js";
import { KnowledgeDocModel, WorkerProfileModel } from "../models/index.js";
import { BUILTIN_EN_TITLES, KNOWLEDGE_DOCS } from "./knowledgeDocs.js";

/** The text a worker profile is embedded from. One definition for startup, reindex and backfill. */
export const workerEmbeddingText = (w: {
  service_type?: string | null;
  skills?: string[] | null;
  bio?: string | null;
  city?: string | null;
  area?: string | null;
}) => [w.service_type, (w.skills ?? []).join(", "), w.bio, w.city, w.area].filter(Boolean).join(". ");

export const knowledgeEmbeddingText = (d: { title: string; content: string }) => `${d.title}. ${d.content}`;

/** Docs/profiles whose vector is missing or was made by a different embedding model. */
const needsEmbedding = (model: string | undefined) => ({
  $or: [
    { embedding: { $exists: false } },
    { embedding: { $size: 0 } },
    { embedding: null },
    ...(model ? [{ embedding_model: { $ne: model } }] : []),
  ],
});

/**
 * Upserts the built-in FAQ docs (every language); re-embeds only docs that are new,
 * whose text changed, or that were embedded with another model.
 */
export const seedKnowledge = async (embedder: Embedder) => {
  // Copies seeded before docs had a key/lang would duplicate the English ones: remove them.
  await KnowledgeDocModel.deleteMany({ key: { $exists: false }, title: { $in: BUILTIN_EN_TITLES } });

  let changed = 0;
  for (const d of KNOWLEDGE_DOCS) {
    const existing = await KnowledgeDocModel.findOne({ key: d.key, lang: d.lang }).select("+embedding").lean();
    const upToDate =
      existing &&
      existing.content === d.content &&
      existing.title === d.title &&
      (existing.embedding?.length ?? 0) > 0 &&
      (!embedder.model || existing.embedding_model === embedder.model);
    if (upToDate) continue;
    await KnowledgeDocModel.updateOne(
      { key: d.key, lang: d.lang },
      {
        $set: {
          ...d,
          embedding: await embedder.embed(knowledgeEmbeddingText(d)),
          ...(embedder.model ? { embedding_model: embedder.model } : {}),
        },
      },
      { upsert: true },
    );
    changed++;
  }
  return changed;
};

/** Embeds worker profiles (all of them with `force`, otherwise only missing / stale ones). */
export const embedWorkers = async (embedder: Embedder, o: { force?: boolean } = {}) => {
  const filter = o.force ? {} : needsEmbedding(embedder.model);
  let n = 0;
  for await (const w of WorkerProfileModel.find(filter)) {
    await WorkerProfileModel.updateOne(
      { _id: w._id },
      {
        $set: {
          embedding: await embedder.embed(workerEmbeddingText(w)),
          ...(embedder.model ? { embedding_model: embedder.model } : {}),
          embedding_updated_at: new Date(),
        },
      },
      { timestamps: false },
    );
    n++;
  }
  return n;
};

/** Embeds knowledge docs that were added by hand without an embedding (or with another model). */
export const embedKnowledge = async (embedder: Embedder, o: { force?: boolean } = {}) => {
  const filter = o.force ? {} : needsEmbedding(embedder.model);
  let n = 0;
  for await (const d of KnowledgeDocModel.find(filter)) {
    await KnowledgeDocModel.updateOne(
      { _id: d._id },
      {
        $set: {
          embedding: await embedder.embed(knowledgeEmbeddingText(d)),
          ...(embedder.model ? { embedding_model: embedder.model } : {}),
        },
      },
      { timestamps: false },
    );
    n++;
  }
  return n;
};

export interface IndexStatus {
  state: "pending" | "running" | "ready" | "failed";
  knowledgeDocs?: number;
  workersEmbedded?: number;
  embeddingModel?: string;
  error?: string;
}

/**
 * Runs once at startup so RAG works without remembering the manual scripts:
 * seeds the FAQ, then embeds any worker profiles/docs that have no vector yet
 * (e.g. maids created by `npm run seed` in the backend) or an outdated one.
 * `onReady` lets the BM25 index rebuild from the freshly seeded docs.
 */
export const ensureRagIndex = async (
  embedder: Embedder,
  log: Logger,
  status: IndexStatus,
  onReady?: () => Promise<unknown>,
) => {
  status.state = "running";
  status.embeddingModel = embedder.model;
  try {
    const seeded = await seedKnowledge(embedder);
    const docs = await embedKnowledge(embedder);
    const workers = await embedWorkers(embedder);
    status.state = "ready";
    status.knowledgeDocs = await KnowledgeDocModel.countDocuments();
    status.workersEmbedded = workers;
    log.info("RAG index ready", {
      knowledgeSeededOrUpdated: seeded,
      knowledgeEmbedded: docs,
      workersEmbedded: workers,
      model: embedder.model,
    });
    await onReady?.();
  } catch (err) {
    status.state = "failed";
    status.error = String((err as Error)?.message ?? err).slice(0, 300);
    log.error("RAG indexing failed", { err: status.error });
  }
};
