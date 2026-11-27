import { randomUUID } from "node:crypto";
import { BookingConfirmations } from "./confirmations.js";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { authenticate } from "../auth/index.js";
import type { Deps } from "../deps.js";
import { runChatTurn } from "./agent.js";
import { moderateOutput } from "./guardrails/moderation.js";
import { maskPii } from "./guardrails/pii.js";
import { rateLimitMiddleware } from "./guardrails/rateLimit.js";
import { sanitizeInput } from "./guardrails/sanitize.js";
import type { WorkerCardData } from "./tools.js";
import { loadHistory, saveTurn } from "./memory.js";
import { FALLBACK_MESSAGE, PROMPT_CANARY } from "./systemPrompt.js";
import { LlmError } from "../infra/llm.js";

/** User-facing text for a failed turn: say what is actually wrong when we know it. */
const BUSY: Record<string, string> = {
  en: "The AI assistant is busy right now (model rate limit reached). Please try again in a minute.",
  hi: "असिस्टेंट अभी व्यस्त है। कृपया एक मिनट बाद फिर से कोशिश करें।",
  mr: "असिस्टंट सध्या व्यस्त आहे. कृपया एका मिनिटाने पुन्हा प्रयत्न करा.",
};
const TROUBLE: Record<string, string> = {
  en: FALLBACK_MESSAGE,
  hi: "अभी कुछ गड़बड़ है, यह काम नहीं हो सका। कृपया थोड़ी देर बाद फिर से कोशिश करें।",
  mr: "सध्या काहीतरी अडचण आहे, हे काम होऊ शकले नाही. कृपया थोड्या वेळाने पुन्हा प्रयत्न करा.",
};

export const failureMessage = (err: unknown, lang = "en"): string => {
  if (err instanceof LlmError && err.kind === "auth")
    return "The AI assistant can't sign in to its language model (the GROQ_API_KEY is missing, invalid or revoked). Please ask the administrator to update it in ai-service/.env.";
  if (err instanceof LlmError && err.kind === "rate_limit") return BUSY[lang] ?? BUSY.en!;
  return TROUBLE[lang] ?? FALLBACK_MESSAGE;
};

const bodySchema = z.object({
  message: z.unknown(),
  sessionId: z
    .string()
    .regex(/^[\w-]{1,64}$/)
    .default("default"),
  /** App language; the assistant replies in it unless the user writes in another one. */
  language: z.enum(["en", "hi", "mr"]).default("en"),
});

const CHUNK_CHARS = 24;

const sse = (res: Response, event: string, data: unknown) =>
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

export const chatRouter = (deps: Deps) => {
  const router = Router();

  router.post(
    "/chat",
    authenticate(deps.config.ACCESS_TOKEN_SECRET),
    rateLimitMiddleware(deps.kv, deps.config.CHAT_RATE_LIMIT_PER_MIN, "chat"),
    async (req: Request, res: Response) => {
      const user = req.user!;
      const body = bodySchema.safeParse(req.body);
      if (!body.success) {
        res.status(400).json({ error: "invalid_input", message: "Invalid request" });
        return;
      }
      const message = sanitizeInput(body.data.message); // throws HttpError(400) -> error handler
      const { sessionId, language } = body.data;
      const turnId = randomUUID(); // a booking must be previewed in an earlier turn than it's confirmed

      // 1) Produce the complete answer first, so moderation runs before any byte is streamed.
      let text: string;
      let degraded = false;
      let changed: string[] = [];
      let canaries = [PROMPT_CANARY];
      let workers: WorkerCardData[] = [];
      try {
        const history = await loadHistory(deps.kv, user.id, sessionId);
        const turn = await runChatTurn({
          llm: deps.llm,
          ctx: {
            user,
            gateway: deps.gateway,
            retriever: deps.retriever,
            lang: language,
            confirmations: new BookingConfirmations(deps.kv, user.id),
            turnId,
          },
          history,
          userMessage: message,
          log: deps.log,
        });
        text = turn.text;
        canaries = [PROMPT_CANARY, turn.nonce];
        workers = turn.workers;
        // what the assistant actually changed, so the app can refresh those screens
        changed = [...new Set(turn.ledger.filter((e) => e.mutating && e.ok).map((e) => e.tool))];
      } catch (err) {
        deps.log.error("chat turn failed", {
          user: user.id,
          kind: err instanceof LlmError ? err.kind : "internal",
          err: String(err),
        });
        text = failureMessage(err, language);
        degraded = true;
      }

      const moderated = moderateOutput(text, canaries);
      if (!moderated.allowed) deps.log.warn("output blocked", { user: user.id, reason: moderated.reason });
      const finalText = moderated.text;

      // 2) Stream it.
      res.status(200).set({
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      res.flushHeaders();
      for (let i = 0; i < finalText.length && !res.destroyed; i += CHUNK_CHARS) {
        sse(res, "token", { text: finalText.slice(i, i + CHUNK_CHARS) });
      }
      // Recommendation cards: built server-side from the search result; withheld if the reply was blocked.
      if (workers.length && moderated.allowed && !degraded) sse(res, "workers", { workers });
      sse(res, "done", { degraded, blocked: !moderated.allowed, changed });
      res.end();

      // 3) Persist masked transcript (skip degraded turns so errors don't pollute memory).
      if (!degraded) {
        try {
          await saveTurn(deps.kv, user.id, sessionId, message, finalText);
        } catch (err) {
          deps.log.warn("could not save session", { err: maskPii(String(err)) });
        }
      }
    },
  );

  return router;
};
