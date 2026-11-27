import type { KV } from "../infra/kv.js";
import { maskPii } from "./guardrails/pii.js";

export const MAX_TURNS = 10;
export const SESSION_TTL_SECONDS = 60 * 60 * 24;

export interface StoredMessage {
  role: "user" | "assistant";
  content: string;
}

// The key always includes the verified user id, so one user can never read another's session.
const key = (userId: string, sessionId: string) => `chat:${userId}:${sessionId}`;

export const loadHistory = async (kv: KV, userId: string, sessionId: string) => {
  const raw = await kv.lrange(key(userId, sessionId), -MAX_TURNS * 2, -1);
  const out: StoredMessage[] = [];
  for (const line of raw) {
    try {
      const m = JSON.parse(line) as StoredMessage;
      if ((m.role === "user" || m.role === "assistant") && typeof m.content === "string") out.push(m);
    } catch {
      // skip corrupt entry
    }
  }
  return out;
};

/** Stores one turn (user + assistant) with PII masked; keeps the last MAX_TURNS turns. */
export const saveTurn = async (
  kv: KV,
  userId: string,
  sessionId: string,
  userText: string,
  assistantText: string,
) => {
  const k = key(userId, sessionId);
  await kv.rpush(
    k,
    JSON.stringify({ role: "user", content: maskPii(userText) }),
    JSON.stringify({ role: "assistant", content: maskPii(assistantText) }),
  );
  await kv.ltrim(k, -MAX_TURNS * 2, -1);
  await kv.expire(k, SESSION_TTL_SECONDS);
};
