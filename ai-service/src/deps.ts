import type { Config } from "./config.js";
import type { GatewayClient } from "./chat/gateway.js";
import type { EventBus } from "./infra/events.js";
import type { LlmClient } from "./infra/llm.js";
import type { KV } from "./infra/kv.js";
import type { Logger } from "./infra/logger.js";
import type { AnalysisRepo } from "./nlp/service.js";
import type { Retriever } from "./rag/retriever.js";
import type { ModelStore } from "./ml/modelStore.js";
import type { TrustSafety } from "./trust/service.js";
import type { Recommender } from "./recsys/recommender.js";

/** Everything the app needs from the outside world, so tests can inject fakes. */
export interface Deps {
  config: Config;
  kv: KV;
  bus: EventBus;
  llm: LlmClient;
  retriever: Retriever;
  gateway: GatewayClient;
  analysisRepo: AnalysisRepo;
  /** ML-first review/complaint analysis + fake-review detection (optional: falls back to LLM-only). */
  trust?: TrustSafety;
  /** Learned "Recommended for you" feed (optional). */
  recommender?: Recommender;
  /** Exported ML models (hot-reloaded from MODELS_DIR). */
  models?: ModelStore;
  /** Re-embeds one worker profile (called by the main API after profile changes). */
  reindexWorker?: (userId: string) => Promise<void>;
  log: Logger;
  /** Extra readiness details for GET /health (database, LLM, RAG index). */
  health?: () => Record<string, unknown>;
  /** Tracks fire-and-forget jobs so shutdown/tests can wait for them. */
  background: { run(job: () => Promise<unknown>): void; drain(): Promise<void> };
}

export const createBackground = (): Deps["background"] => {
  const pending = new Set<Promise<unknown>>();
  return {
    run(job) {
      const p = job().catch(() => undefined);
      pending.add(p);
      void p.finally(() => pending.delete(p));
    },
    async drain() {
      while (pending.size) await Promise.all([...pending]);
    },
  };
};
