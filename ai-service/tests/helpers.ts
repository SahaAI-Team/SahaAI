import jwt from "jsonwebtoken";
import { createApp } from "../src/app.js";
import type { GatewayClient, GatewayResult } from "../src/chat/gateway.js";
import type { Config } from "../src/config.js";
import { createBackground, type Deps } from "../src/deps.js";
import type { Embedder } from "../src/infra/embedder.js";
import { RedisEventBus } from "../src/infra/events.js";
import { MemoryKV } from "../src/infra/kv.js";
import type { LlmClient, LlmMessage, LlmResult, ToolSpec } from "../src/infra/llm.js";
import { silentLogger } from "../src/infra/logger.js";
import type { AnalysisRepo } from "../src/nlp/service.js";
import { Retriever, type KnowledgeHit, type VectorStore, type WorkerHit } from "../src/rag/retriever.js";

export const config: Config = {
  PORT: 0,
  MONGODB_URI: "mongodb://unused",
  MONGODB_DB: "unused",
  REDIS_URL: "redis://unused",
  ACCESS_TOKEN_SECRET: "test-secret",
  INTERNAL_SERVICE_TOKEN: "internal-token-1234567",
  GATEWAY_BASE_URL: "http://gateway.test",
  GROQ_API_KEY: "unused",
  GROQ_MODEL: "unused",
  EMBEDDING_MODEL: "unused",
  CHAT_RATE_LIMIT_PER_MIN: 100,
  RAG_MODE: "vector", // the fake store has no BM25 side; hybrid is covered in tests/unit/hybrid.test.ts
  MODELS_DIR: "models",
};

export const tokenFor = (role: "household" | "worker" | "admin", id = "u".repeat(24)) =>
  jwt.sign({ id, email: "x@example.com", role }, config.ACCESS_TOKEN_SECRET, { algorithm: "HS256" });

export type LlmStep = LlmResult | ((messages: LlmMessage[], tools?: ToolSpec[]) => LlmResult) | Error;

/** Plays back scripted responses and records every request it receives. */
export class ScriptedLlm implements LlmClient {
  calls: { messages: LlmMessage[]; tools?: ToolSpec[]; json?: boolean }[] = [];
  constructor(private steps: LlmStep[]) {}
  async chat(messages: LlmMessage[], opts: { tools?: ToolSpec[]; json?: boolean } = {}) {
    this.calls.push({ messages: structuredClone(messages), ...opts });
    const step = this.steps.shift();
    if (!step) throw new Error("ScriptedLlm: no more steps");
    if (step instanceof Error) throw step;
    return typeof step === "function" ? step(messages, opts.tools) : step;
  }
}

export const say = (content: string): LlmResult => ({ content, toolCalls: [] });
export const callTool = (name: string, args: unknown, id = "call_1"): LlmResult => ({
  content: "",
  toolCalls: [{ id, name, args }],
});

export class FakeGateway implements GatewayClient {
  calls: { method: string; path: string; token: string; body?: unknown }[] = [];
  constructor(private respond: (path: string) => GatewayResult = () => ({ ok: true, status: 200, data: {} })) {}
  async call(method: "GET" | "POST" | "PATCH", path: string, token: string, body?: unknown) {
    this.calls.push({ method, path, token, body });
    return this.respond(path);
  }
}

export const fakeEmbedder: Embedder = { dimensions: 3, embed: async () => [0.1, 0.2, 0.3] };

export class FakeStore implements VectorStore {
  constructor(
    public workers: WorkerHit[] = [],
    public knowledge: KnowledgeHit[] = [],
  ) {}
  async searchWorkers() {
    return this.workers;
  }
  async searchKnowledge() {
    return this.knowledge;
  }
}

export const makeDeps = (o: {
  llm: LlmClient;
  gateway?: GatewayClient;
  store?: VectorStore;
  kv?: MemoryKV;
  analysisRepo?: AnalysisRepo;
  cfg?: Partial<Config>;
}) => {
  const kv = o.kv ?? new MemoryKV();
  const saved: Parameters<AnalysisRepo["save"]>[0][] = [];
  const deps: Deps = {
    config: { ...config, ...o.cfg },
    kv,
    bus: new RedisEventBus(kv),
    llm: o.llm,
    retriever: new Retriever(fakeEmbedder, o.store ?? new FakeStore()),
    gateway: o.gateway ?? new FakeGateway(),
    analysisRepo: o.analysisRepo ?? { save: async (a) => void saved.push(a) },
    log: silentLogger,
    background: createBackground(),
  };
  return { deps, kv, saved, app: createApp(deps) };
};

export const parseSse = (body: string) => {
  const events: { event: string; data: any }[] = [];
  for (const block of body.split("\n\n").filter(Boolean)) {
    const event = /^event: (.+)$/m.exec(block)?.[1] ?? "message";
    const data = /^data: (.+)$/m.exec(block)?.[1];
    events.push({ event, data: data ? JSON.parse(data) : null });
  }
  return {
    events,
    text: events.filter((e) => e.event === "token").map((e) => e.data.text).join(""),
    done: events.find((e) => e.event === "done")?.data,
  };
};

export const workerHit = (o: Partial<WorkerHit> = {}): WorkerHit => ({
  id: "w1",
  userId: "a".repeat(24),
  serviceType: "maid",
  skills: [],
  bio: null,
  city: "Bengaluru",
  area: null,
  hourlyRate: 200,
  experienceYears: 3,
  availability: { monday: ["morning"] },
  reliabilityScore: 80,
  avgRating: 4.5,
  fullName: "Asha Rao",
  isVerified: true,
  updatedAt: new Date(),
  similarity: 0.8,
  ...o,
});
