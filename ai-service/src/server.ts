import "dotenv/config";
import { Redis } from "ioredis";
import mongoose from "mongoose";
import { createApp } from "./app.js";
import { HttpGatewayClient } from "./chat/gateway.js";
import { loadConfig } from "./config.js";
import { createBackground } from "./deps.js";
import { MiniLmEmbedder } from "./infra/embedder.js";
import { LocalEventBus, RedisEventBus } from "./infra/events.js";
import { MemoryKV } from "./infra/kv.js";
import { GroqLlm, NotConfiguredLlm } from "./infra/llm.js";
import { logger } from "./infra/logger.js";
import { ComplaintModel, ReviewAnalysisModel, WorkerProfileModel } from "./models/index.js";
import { ModelStore } from "./ml/modelStore.js";
import { TrustSafety } from "./trust/service.js";
import { Recommender } from "./recsys/recommender.js";
import { ensureRagIndex, workerEmbeddingText, type IndexStatus } from "./rag/indexing.js";
import { MongoLexicalStore } from "./rag/lexicalStore.js";
import { MongoVectorStore } from "./rag/mongoVectorStore.js";
import { Retriever } from "./rag/retriever.js";
import { recomputeForWorker, startReliabilityConsumer } from "./reliability/recompute.js";

const config = loadConfig();

// Redis is optional: without it, sessions / rate limits / events live in this process.
const redis = config.REDIS_URL ? new Redis(config.REDIS_URL) : undefined;
const subscriber = config.REDIS_URL ? new Redis(config.REDIS_URL) : undefined; // subscribe mode needs its own connection
redis?.on("error", (err) => logger.error("redis error", { err: String(err) }));
subscriber?.on("error", (err) => logger.error("redis subscriber error", { err: String(err) }));
if (subscriber) await startReliabilityConsumer(subscriber, logger);
else logger.warn("REDIS_URL not set: using in-memory sessions/rate limits (single instance only)");

const groqKey = config.GROQ_API_KEY?.trim();
if (!groqKey) logger.warn("GROQ_API_KEY not set: chat will reply that the assistant is not configured");

const embedder = new MiniLmEmbedder(config.EMBEDDING_MODEL);
const store = new MongoVectorStore(logger);
const lexical = new MongoLexicalStore(logger);
let vectorDown: string | null = null; // last embedding failure, shown on /health
const ragIndex: IndexStatus = { state: "pending" };
const background = createBackground();
const llm = groqKey ? new GroqLlm(groqKey, config.GROQ_MODEL) : new NotConfiguredLlm();
const models = new ModelStore(config.MODELS_DIR, logger);
const trust = new TrustSafety({ models, embedder, llm, llmConfigured: Boolean(groqKey), log: logger });
const recommender = new Recommender({ models, log: logger });

const app = createApp({
  config,
  kv: redis ?? new MemoryKV(),
  bus: redis
    ? new RedisEventBus(redis)
    : new LocalEventBus(async (workerId) => {
        const score = await recomputeForWorker(workerId);
        logger.info("reliability recomputed", { workerId, score });
      }),
  llm,
  trust,
  recommender,
  models,
  retriever: new Retriever(embedder, store, undefined, {
    lexical,
    mode: config.RAG_MODE,
    onVectorError: (err) => {
      vectorDown = String((err as Error)?.message ?? err).slice(0, 200);
      logger.warn("vector search unavailable; answered with BM25 only", { err: vectorDown });
    },
  }),
  gateway: new HttpGatewayClient(config.GATEWAY_BASE_URL),
  analysisRepo: {
    async save(a) {
      await ReviewAnalysisModel.findOneAndUpdate(
        { source: a.source as "review" | "complaint", source_id: a.sourceId },
        {
          worker_id: a.workerId,
          sentiment: a.sentiment,
          category: a.category,
          severity: a.severity,
          summary: a.summary,
          ...(a.method ? { method: a.method } : {}),
          ...(a.confidence !== undefined ? { confidence: a.confidence } : {}),
          ...(a.escalate !== undefined ? { escalate: a.escalate } : {}),
          ...(a.guard !== undefined ? { guard: a.guard } : {}),
          ...(a.ml !== undefined ? { ml: a.ml } : {}),
          ...(a.fraud_score !== undefined ? { fraud_score: a.fraud_score } : {}),
          ...(a.suspected_fake !== undefined ? { suspected_fake: a.suspected_fake } : {}),
          ...(a.fraud_reasons !== undefined ? { fraud_reasons: a.fraud_reasons } : {}),
        },
        { upsert: true },
      );
    },
    async annotateComplaint(id, a) {
      if (!mongoose.isValidObjectId(id)) return;
      await ComplaintModel.updateOne(
        { _id: id },
        {
          $set: {
            category: a.category,
            sentiment: a.sentiment,
            severity: a.severity,
            priority: a.priority,
            escalated: a.escalated,
            analysis_summary: a.summary,
          },
        },
      );
    },
  },
  async reindexWorker(userId) {
    const w = await WorkerProfileModel.findOne({ user_id: userId });
    if (!w) return;
    await WorkerProfileModel.updateOne(
      { _id: w._id },
      {
        $set: {
          embedding: await embedder.embed(workerEmbeddingText(w)),
          embedding_model: embedder.model,
          embedding_updated_at: new Date(),
        },
      },
      { timestamps: false },
    );
    logger.info("worker re-embedded", { userId });
    void lexical.refresh(); // keyword index picks up the edit right away too
  },
  health: () => ({
    mongo: ["disconnected", "connected", "connecting", "disconnecting"][mongoose.connection.readyState] ?? "unknown",
    llm: groqKey ? "groq" : "not_configured",
    models: models.info(["trust_text", "trust_text_embed", "trust_fraud", "recommender"]),
    rag: {
      index: ragIndex,
      mode: config.RAG_MODE,
      search: store.mode,
      bm25: lexical.stats,
      ...(vectorDown ? { vectorError: vectorDown } : {}),
    },
  }),
  log: logger,
  background,
});

// Listen first so the app can report "AI service up, database still connecting" instead of
// the whole assistant looking offline because of a slow/failed first DB connection.
const server = app.listen(config.PORT, () => logger.info(`ai-service listening on ${config.PORT}`));
server.on("error", (err) => {
  logger.error("could not start HTTP server", { err: String(err) });
  process.exit(1);
});

const connectWithRetry = async () => {
  for (let attempt = 1; ; attempt++) {
    try {
      await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB, serverSelectionTimeoutMS: 10_000 });
      logger.info("MongoDB connected", { db: config.MONGODB_DB });
      return;
    } catch (err) {
      const wait = Math.min(30, 2 ** attempt);
      logger.error(`MongoDB connection failed (attempt ${attempt}); retrying in ${wait}s`, { err: String(err) });
      await new Promise((r) => setTimeout(r, wait * 1000));
    }
  }
};

void connectWithRetry().then(() => {
  void lexical.refresh(); // BM25 works immediately, even while the embedding model loads
  background.run(() => ensureRagIndex(embedder, logger, ragIndex, () => lexical.refresh()));
});

const shutdown = async () => {
  server.close();
  await background.drain();
  redis?.disconnect();
  subscriber?.disconnect();
  await mongoose.disconnect();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
