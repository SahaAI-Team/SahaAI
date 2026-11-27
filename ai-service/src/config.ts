import { z } from "zod";

const schema = z.object({
  PORT: z.coerce.number().default(4100),
  MONGODB_URI: z.string().min(1),
  MONGODB_DB: z.string().default("sahaai"), // must match the main API's database
  // Optional: without Redis, sessions/rate limits/events run in-process (fine for a single instance).
  REDIS_URL: z.string().optional(),
  ACCESS_TOKEN_SECRET: z.string().min(1),
  INTERNAL_SERVICE_TOKEN: z.string().min(16),
  GATEWAY_BASE_URL: z.string().url().default("http://localhost:3000"),
  // Optional so retrieval still works before a key is set; chat then explains it is not configured.
  GROQ_API_KEY: z.string().optional(),
  GROQ_MODEL: z.string().default("openai/gpt-oss-120b"),
  // Multilingual (en/hi/mr). Changing it re-embeds everything automatically on next start.
  EMBEDDING_MODEL: z.string().default("Xenova/paraphrase-multilingual-MiniLM-L12-v2"),
  // hybrid = BM25 + vectors fused with RRF (default); vector or lexical for comparisons
  RAG_MODE: z.enum(["hybrid", "vector", "lexical"]).default("hybrid"),
  // Folder with the exported ML models (trust & safety, recommender); see ml/README.md
  MODELS_DIR: z.string().default("models"),
  CHAT_RATE_LIMIT_PER_MIN: z.coerce.number().default(20),
});

export type Config = z.infer<typeof schema>;

export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config =>
  schema.parse(env);
