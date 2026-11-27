import type { KV } from "./kv.js";

export const RELIABILITY_CHANNEL = "sahaai:reliability.recompute";

export interface ReliabilityRecomputeEvent {
  type: "reliability.recompute";
  workerId: string;
  reviewId: string;
  sentiment: string;
  severity: number;
  emittedAt: string;
}

export type ReliabilityRecomputeInput = Omit<ReliabilityRecomputeEvent, "type" | "emittedAt">;

export interface EventBus {
  emitReliabilityRecompute(e: ReliabilityRecomputeInput): Promise<void>;
}

/** Redis pub/sub bus. Delivery is at-most-once; see README for the Streams upgrade path. */
export class RedisEventBus implements EventBus {
  constructor(private kv: KV) {}
  async emitReliabilityRecompute(e: ReliabilityRecomputeInput) {
    const event: ReliabilityRecomputeEvent = {
      type: "reliability.recompute",
      emittedAt: new Date().toISOString(),
      ...e,
    };
    await this.kv.publish(RELIABILITY_CHANNEL, JSON.stringify(event));
  }
}

/** Single-instance alternative to Redis pub/sub: recompute right away, in-process. */
export class LocalEventBus implements EventBus {
  constructor(private onRecompute: (workerId: string) => Promise<unknown>) {}
  async emitReliabilityRecompute(e: ReliabilityRecomputeInput) {
    await this.onRecompute(e.workerId);
  }
}
