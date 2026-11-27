import type { LlmClient, LlmMessage } from "../infra/llm.js";
import { ForbiddenToolError } from "../errors.js";
import type { Logger } from "../infra/logger.js";
import { enforceActionClaims, type LedgerEntry } from "./guardrails/claims.js";
import { createBoundary } from "./guardrails/context.js";
import { assertToolAllowed, isKnownTool, TOOL_POLICY } from "./guardrails/permissions.js";
import type { StoredMessage } from "./memory.js";
import { buildSystemPrompt, FALLBACK_MESSAGE } from "./systemPrompt.js";
import { getToolDef, toolSpecsForRole, type ToolContext, type WorkerCardData } from "./tools.js";

export const MAX_TOOL_STEPS = 4;

export interface TurnResult {
  text: string;
  ledger: LedgerEntry[];
  nonce: string;
  /** Workers from the most recent successful find_workers call, for the recommendation UI. */
  workers: WorkerCardData[];
}

/**
 * One chat turn. The model chooses between answering, retrieving knowledge (RAG tools) and
 * calling action tools. Every call is re-authorised server-side against the JWT role,
 * validated with zod, and its result is fed back wrapped as untrusted data.
 */
export const runChatTurn = async (o: {
  llm: LlmClient;
  ctx: ToolContext;
  history: StoredMessage[];
  userMessage: string;
  log: Logger;
}): Promise<TurnResult> => {
  const { llm, ctx, history, userMessage, log } = o;
  const boundary = createBoundary();
  const ledger: LedgerEntry[] = [];
  const found: { workers: WorkerCardData[] } = { workers: [] };
  const specs = toolSpecsForRole(ctx.user.role);

  const messages: LlmMessage[] = [
    { role: "system", content: buildSystemPrompt({ role: ctx.user.role, nonce: boundary.nonce, lang: ctx.lang }) },
    ...history.map((m): LlmMessage => ({ role: m.role, content: m.content })),
    { role: "user", content: userMessage },
  ];

  for (let step = 0; step < MAX_TOOL_STEPS; step++) {
    const res = await llm.chat(messages, { tools: specs });
    if (res.toolCalls.length === 0) {
      return {
        text: enforceActionClaims(res.content.trim() || FALLBACK_MESSAGE, ledger),
        ledger,
        nonce: boundary.nonce,
        workers: found.workers,
      };
    }

    messages.push({ role: "assistant", content: res.content, toolCalls: res.toolCalls });

    for (const call of res.toolCalls) {
      const result = await executeToolCall(call.name, call.args, ctx, ledger, log, found);
      messages.push({
        role: "tool",
        toolCallId: call.id,
        name: call.name,
        content: boundary.wrap(`tool:${call.name}`, JSON.stringify(result)),
      });
    }
  }

  // Step budget exhausted without a final answer.
  return { text: enforceActionClaims(FALLBACK_MESSAGE, ledger), ledger, nonce: boundary.nonce, workers: [] };
};

/** Models send `null` for "not provided"; our schemas use undefined for that. */
const dropNulls = (args: unknown) =>
  args && typeof args === "object" && !Array.isArray(args)
    ? Object.fromEntries(Object.entries(args as Record<string, unknown>).filter(([, v]) => v !== null))
    : args;

const executeToolCall = async (
  name: string,
  rawArgs: unknown,
  ctx: ToolContext,
  ledger: LedgerEntry[],
  log: Logger,
  found: { workers: WorkerCardData[] },
) => {
  const mutating = isKnownTool(name) ? TOOL_POLICY[name].mutating : true;
  const record = (ok: boolean, detail: string) => ledger.push({ tool: name, mutating, ok, detail });

  try {
    if (!isKnownTool(name)) {
      record(false, "unknown tool");
      return { ok: false, error: "unknown_tool" };
    }
    assertToolAllowed(ctx.user.role, name); // authoritative check, role from verified JWT

    const def = getToolDef(name);
    const parsed = def.schema.safeParse(dropNulls(rawArgs));
    if (!parsed.success) {
      const detail = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      record(false, "invalid arguments");
      return { ok: false, error: "invalid_arguments", detail };
    }

    const outcome = await def.run(parsed.data, ctx);
    record(outcome.ok, outcome.detail);
    if (outcome.ok && outcome.workers) found.workers = outcome.workers; // latest search wins
    return { ok: outcome.ok, ...(outcome.ok ? { data: outcome.data } : { error: outcome.detail }) };
  } catch (err) {
    if (err instanceof ForbiddenToolError) {
      log.warn("tool call denied", { tool: name, role: ctx.user.role, user: ctx.user.id });
      record(false, "not permitted for your account");
      return { ok: false, error: "forbidden" };
    }
    log.error("tool call crashed", { tool: name, err: String(err) });
    record(false, "temporary error");
    return { ok: false, error: "tool_error" };
  }
};
