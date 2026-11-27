import "dotenv/config";
import mongoose from "mongoose";
import { loadConfig } from "../src/config.js";

/**
 * Creates the two Atlas Vector Search indexes (idempotent). Building takes ~1 minute on Atlas.
 * Optional: without them (or on a local / non-Atlas MongoDB) the service falls back to an
 * in-process vector search automatically, so RAG still works.
 */
const config = loadConfig();
await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB });
const db = mongoose.connection.db!;

const INDEXES = [
  {
    collection: "workerprofiles",
    name: "worker_embedding_idx",
    fields: [
      { type: "vector", path: "embedding", numDimensions: 384, similarity: "cosine" },
      { type: "filter", path: "service_type" },
      { type: "filter", path: "is_verified" },
    ],
  },
  {
    collection: "knowledgedocuments",
    name: "knowledge_embedding_idx",
    fields: [{ type: "vector", path: "embedding", numDimensions: 384, similarity: "cosine" }],
  },
];

const atlasUnsupported = (err: unknown) => {
  console.warn(
    `! Atlas Vector Search is not available on this MongoDB (${String((err as Error)?.message ?? err)}).\n` +
      "  That's OK: the AI service will use its built-in in-process vector search instead.",
  );
};

try {
  for (const idx of INDEXES) {
    const exists = (await db.listCollections({ name: idx.collection }).toArray()).length > 0;
    if (!exists) await db.createCollection(idx.collection);
    const col = db.collection(idx.collection);
    const have = (await col.listSearchIndexes(idx.name).toArray()) as { status?: string }[];
    if (have.length) {
      console.log(`= ${idx.name} already exists (status: ${have[0]!.status})`);
      continue;
    }
    await col.createSearchIndex({ name: idx.name, type: "vectorSearch", definition: { fields: idx.fields } });
    console.log(`+ created ${idx.name} on ${idx.collection}`);
  }

  // Wait until they are queryable.
  for (let i = 0; i < 40; i++) {
    const states = await Promise.all(
      INDEXES.map(
        async (idx) =>
          ((await db.collection(idx.collection).listSearchIndexes(idx.name).toArray()) as { queryable?: boolean }[])[0],
      ),
    );
    if (states.every((s) => s?.queryable)) {
      console.log("indexes are ready");
      break;
    }
    if (i === 39) console.log("indexes still building — retry the search in a minute");
    await new Promise((r) => setTimeout(r, 5000));
  }
} catch (err) {
  atlasUnsupported(err);
}
await mongoose.disconnect();
