import "dotenv/config";
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";
import { MiniLmEmbedder } from "../src/infra/embedder.js";
import { KnowledgeDocModel } from "../src/models/index.js";
import { seedKnowledge } from "../src/rag/indexing.js";
import { KNOWLEDGE_DOCS } from "../src/rag/knowledgeDocs.js";

/**
 * Upserts the FAQ/policy docs (src/rag/knowledgeDocs.ts) with embeddings. Safe to re-run.
 * The AI service also does this automatically on startup.
 */
const config = loadConfig();
await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB });
const changed = await seedKnowledge(new MiniLmEmbedder(config.EMBEDDING_MODEL));
console.log(
  `knowledge docs: ${KNOWLEDGE_DOCS.length} defined, ${changed} added/updated, ${await KnowledgeDocModel.countDocuments()} in DB`,
);
await mongoose.disconnect();
