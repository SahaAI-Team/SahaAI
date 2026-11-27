import { ChatGroq } from "@langchain/groq";
import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import { tool } from "@langchain/core/tools";
import { z } from "zod";

export interface ToolCall {
  id: string;
  name: string;
  args: unknown;
}
export type LlmMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[] }
  | { role: "tool"; content: string; toolCallId: string; name: string };

export interface ToolSpec {
  name: string;
  description: string;
  schema: z.ZodObject<z.ZodRawShape>;
}
export interface LlmResult {
  content: string;
  toolCalls: ToolCall[];
}
export interface LlmClient {
  chat(messages: LlmMessage[], opts?: { tools?: ToolSpec[]; json?: boolean }): Promise<LlmResult>;
}

const toLc = (m: LlmMessage): BaseMessage => {
  switch (m.role) {
    case "system":
      return new SystemMessage(m.content);
    case "user":
      return new HumanMessage(m.content);
    case "assistant":
      return new AIMessage({
        content: m.content,
        tool_calls: (m.toolCalls ?? []).map((c) => ({
          id: c.id,
          name: c.name,
          args: c.args as Record<string, unknown>,
          type: "tool_call" as const,
        })),
      });
    case "tool":
      return new ToolMessage({ content: m.content, tool_call_id: m.toolCallId, name: m.name });
  }
};

type Invokable = { invoke(m: BaseMessage[]): Promise<AIMessage> };

/**
 * Models frequently send `null` for an optional argument. Groq validates tool calls against
 * the JSON schema server-side and rejects the whole completion (400 "tool_use_failed") when a
 * plain optional field is null, so the schema shown to the model accepts null; the agent
 * strips nulls before running the strict zod validation.
 */
export const nullableOptionals = (schema: z.ZodObject<z.ZodRawShape>) =>
  z.object(
    Object.fromEntries(
      Object.entries(schema.shape).map(([k, v]) => {
        const t = v as z.ZodTypeAny;
        if (t instanceof z.ZodOptional) return [k, (t.unwrap() as z.ZodTypeAny).nullable().optional()];
        if (t instanceof z.ZodDefault) return [k, (t.removeDefault() as z.ZodTypeAny).nullable().optional()];
        return [k, t];
      }),
    ),
  );

/** Why the LLM call failed, in terms the chat route can turn into a helpful message. */
export class LlmError extends Error {
  constructor(
    public kind: "auth" | "rate_limit" | "bad_request" | "unavailable",
    message: string,
  ) {
    super(message);
  }
}

const classify = (err: unknown): LlmError => {
  const e = err as { status?: number; message?: string; error?: { error?: { code?: string } } };
  const status = e?.status ?? Number(/\b(4\d\d|5\d\d)\b/.exec(String(e?.message))?.[1]);
  const msg = String(e?.message ?? err).slice(0, 300);
  if (status === 401 || status === 403 || /invalid api key|invalid_api_key/i.test(msg)) return new LlmError("auth", msg);
  if (status === 429) return new LlmError("rate_limit", msg);
  if (status === 400 || /tool_use_failed|failed to call a function/i.test(msg)) return new LlmError("bad_request", msg);
  return new LlmError("unavailable", msg);
};

const MAX_RATE_LIMIT_WAIT_MS = 40_000;

/** "Please try again in 10.68s" / "in 1m2.5s" / "in 350ms" → milliseconds (+ a small margin). */
export const retryAfterMs = (msg: string): number | null => {
  const m = /try again in (?:(\d+)m)?(\d+(?:\.\d+)?)(ms|s)\b/i.exec(msg);
  if (!m) return null;
  const n = Number(m[2]) * (m[3] === "ms" ? 1 : 1000) + Number(m[1] ?? 0) * 60_000;
  return Math.ceil(n) + 300;
};

export class GroqLlm implements LlmClient {
  private model: ChatGroq;
  constructor(apiKey: string, model: string) {
    this.model = new ChatGroq({ apiKey, model, temperature: 0.2, maxRetries: 1 });
  }

  async chat(messages: LlmMessage[], opts: { tools?: ToolSpec[]; json?: boolean } = {}) {
    let runnable: Invokable = this.model as unknown as Invokable;
    if (opts.tools?.length) {
      // Schemas only: execution stays in our agent loop so permissions are enforced there.
      const lcTools = opts.tools.map((t) =>
        tool(async () => "", { name: t.name, description: t.description, schema: nullableOptionals(t.schema) }),
      );
      runnable = this.model.bindTools(lcTools) as unknown as Invokable;
    } else if (opts.json) {
      runnable = this.model.bind({
        response_format: { type: "json_object" },
      }) as unknown as Invokable;
    }
    const lc = messages.map(toLc);
    let res: AIMessage | undefined;
    let retried = false;
    let waited = 0;
    for (;;) {
      try {
        res = await runnable.invoke(lc);
        break;
      } catch (e) {
        const err = classify(e);
        if (err.kind === "auth") throw err;
        // Per-minute token limit (Groq free tier): it says how long to wait, so wait and go on
        // instead of failing the user's message. Capped so a reply never hangs for long.
        if (err.kind === "rate_limit") {
          const ms = retryAfterMs(err.message);
          if (ms !== null && waited + ms <= MAX_RATE_LIMIT_WAIT_MS) {
            waited += ms;
            await new Promise((r) => setTimeout(r, ms));
            continue;
          }
          throw err;
        }
        // tool_use_failed / transient 5xx: one more try usually succeeds (sampling differs).
        if (retried) throw err;
        retried = true;
      }
    }
    const content = typeof res.content === "string" ? res.content : JSON.stringify(res.content);
    return {
      content,
      toolCalls: (res.tool_calls ?? []).map((c, i) => ({
        id: c.id ?? `call_${i}`,
        name: c.name,
        args: c.args,
      })),
    };
  }
}

/** Used when GROQ_API_KEY isn't set: retrieval still works, chat explains what is missing. */
export class NotConfiguredLlm implements LlmClient {
  async chat(_messages: LlmMessage[], opts: { tools?: ToolSpec[]; json?: boolean } = {}) {
    if (opts.json) throw new LlmError("auth", "GROQ_API_KEY is not set");
    return {
      content:
        "The AI assistant isn't fully set up yet: the server needs a GROQ_API_KEY to answer. Search and browsing still work in the meantime.",
      toolCalls: [],
    };
  }
}
