import "dotenv/config";
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";
import { MiniLmEmbedder } from "../src/infra/embedder.js";
import { embedKnowledge, embedWorkers } from "../src/rag/indexing.js";

/**
 * Re-generates embeddings for ALL worker profiles and knowledge docs (e.g. after changing
 * EMBEDDING_MODEL). Missing embeddings are also filled automatically when the service starts.
 */
const config = loadConfig();
await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB });
const embedder = new MiniLmEmbedder(config.EMBEDDING_MODEL);
const workers = await embedWorkers(embedder, { force: true });
const docs = await embedKnowledge(embedder, { force: true });
console.log(`embedded ${workers} workers, ${docs} knowledge docs`);
await mongoose.disconnect();
