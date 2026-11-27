import express, { type NextFunction, type Request, type Response } from "express";
import { ZodError } from "zod";
import { authenticate, requireInternalToken } from "./auth/index.js";
import { chatRouter } from "./chat/routes.js";
import type { Deps } from "./deps.js";
import { HttpError } from "./errors.js";
import { analyzeRequestSchema, processAnalysis } from "./nlp/service.js";
import { retrieveRequestSchema, SERVICE_TYPES } from "./rag/retriever.js";

export const createApp = (deps: Deps) => {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "32kb" }));

  // Liveness + readiness details. "status: ok" means the process is up and answering.
  app.get("/health", (_req, res) => void res.json({ status: "ok", ...(deps.health?.() ?? {}) }));

  // RAG retrieval — internal only (gateway / other services).
  app.post(
    "/internal/rag/retrieve",
    requireInternalToken(deps.config.INTERNAL_SERVICE_TOKEN),
    async (req, res) => {
      const parsed = retrieveRequestSchema.safeParse(req.body);
      if (!parsed.success) throw new HttpError(400, "Invalid request", "invalid_input");
      const results = await deps.retriever.retrieve(parsed.data);
      res.json({ target: parsed.data.target, count: results.length, results });
    },
  );

  // Keeps a worker searchable right after they create/edit their profile.
  app.post(
    "/internal/rag/reindex-worker",
    requireInternalToken(deps.config.INTERNAL_SERVICE_TOKEN),
    (req, res) => {
      const userId = (req.body as { userId?: unknown })?.userId;
      if (typeof userId !== "string" || !/^[0-9a-f]{24}$/i.test(userId) || !deps.reindexWorker) {
        throw new HttpError(400, "Invalid request", "invalid_input");
      }
      const reindex = deps.reindexWorker;
      deps.background.run(() => reindex(userId));
      res.status(202).json({ status: "accepted" });
    },
  );

  // Learned "Recommended for you" feed (household JWT).
  app.get("/ai/feed", authenticate(deps.config.ACCESS_TOKEN_SECRET), async (req, res) => {
    if (req.user!.role !== "household") throw new HttpError(403, "The feed is for households", "forbidden");
    if (!deps.recommender) throw new HttpError(503, "Recommendations are not available", "unavailable");
    const q = req.query as Record<string, string | undefined>;
    const serviceType = SERVICE_TYPES.find((s) => s === q.serviceType);
    if (q.serviceType && !serviceType) throw new HttpError(400, "Invalid serviceType", "invalid_input");
    const feed = await deps.recommender.feed(req.user!.id, {
      limit: Number(q.limit) || 10,
      ...(serviceType ? { serviceType } : {}),
      ...(q.city && q.city.length <= 80 ? { city: q.city } : {}),
      fresh: q.fresh === "1",
    });
    res.json(feed);
  });

  // Chatbot (JWT).
  app.use("/ai", chatRouter(deps));

  // NLP analyzer — async: acknowledge immediately, analyse in the background.
  app.post(
    "/ai/nlp/analyze",
    requireInternalToken(deps.config.INTERNAL_SERVICE_TOKEN),
    (req, res) => {
      const parsed = analyzeRequestSchema.safeParse(req.body);
      if (!parsed.success) throw new HttpError(400, "Invalid request", "invalid_input");
      deps.background.run(() => processAnalysis(deps, parsed.data));
      res.status(202).json({ status: "accepted" });
    },
  );

  app.use((_req, res) => void res.status(404).json({ error: "not_found" }));

  // Never leak stack traces or raw errors.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return void res.end();
    if (err instanceof HttpError) {
      return void res.status(err.status).json({ error: err.code, message: err.message });
    }
    if (err instanceof ZodError || (err as { type?: string })?.type === "entity.parse.failed") {
      return void res.status(400).json({ error: "invalid_input", message: "Invalid request" });
    }
    deps.log.error("unhandled error", { err: String(err) });
    res.status(503).json({ error: "unavailable", message: "Something went wrong. Please try again." });
  });

  return app;
};
