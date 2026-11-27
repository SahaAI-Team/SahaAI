import type { NextFunction, Request, Response } from "express";
import type { KV } from "../../infra/kv.js";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/** Fixed-window limiter keyed per caller. */
export const checkRateLimit = async (
  kv: KV,
  key: string,
  limit: number,
  windowSeconds = 60,
): Promise<RateLimitResult> => {
  const redisKey = `rl:${key}`;
  const count = await kv.incr(redisKey);
  if (count === 1) await kv.expire(redisKey, windowSeconds);
  if (count <= limit) return { allowed: true, remaining: limit - count, retryAfterSeconds: 0 };
  const ttl = await kv.ttl(redisKey);
  return { allowed: false, remaining: 0, retryAfterSeconds: ttl > 0 ? ttl : windowSeconds };
};

export const rateLimitMiddleware =
  (kv: KV, limit: number, scope: string) =>
  async (req: Request, res: Response, next: NextFunction) => {
    let result: RateLimitResult | undefined;
    try {
      result = await checkRateLimit(kv, `${scope}:${req.user?.id ?? req.ip ?? "anon"}`, limit);
    } catch {
      // Fail open: Redis trouble must not take chat down.
    }
    if (result && !result.allowed) {
      res.setHeader("Retry-After", String(result.retryAfterSeconds));
      res.status(429).json({ error: "rate_limited", message: "Too many messages. Please wait a moment." });
      return;
    }
    next();
  };
