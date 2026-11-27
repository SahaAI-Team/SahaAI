import { Router } from "express";
import { Readable } from "node:stream";
import { verifyJWT } from "../middlewares/auth-middleware.js";
import { APIerror } from "../utils/api-error.js";
import { APIresponse } from "../utils/api-response.js";
import { asyncHandler } from "../utils/async-handler.js";
import { aiServiceUrl } from "../utils/ai-client.js";
import { authorizeRoles } from "../middlewares/auth-middleware.js";
import { searchWorkerProfiles } from "../models/worker-profile-model.js";
import { Interaction } from "../models/interaction-model.js";

const router = Router();

// GET /api/v1/ai/status — lets the UI show whether the assistant is available
router.get(
  "/status",
  asyncHandler(async (req, res) => {
    // online  = the AI service process answers
    // database / llm / rag = its readiness, so the UI can say *why* chat may not work
    let status = { online: false, reason: `AI service not reachable at ${aiServiceUrl()}` };
    try {
      const r = await fetch(new URL("/health", aiServiceUrl()), {
        signal: AbortSignal.timeout(3000),
      });
      const h = await r.json().catch(() => ({}));
      status = {
        online: r.ok,
        database: h.mongo ?? "unknown",
        llm: h.llm ?? "unknown",
        rag: h.rag?.index?.state ?? "unknown",
        ...(r.ok ? {} : { reason: `AI service answered ${r.status}` }),
      };
    } catch {
      // keep the "not reachable" status
    }
    return res.status(200).json(new APIresponse(200, status));
  }),
);

// POST /api/v1/ai/chat — authenticated here, then streamed through from the AI service (SSE).
// The caller's own JWT is forwarded so the AI service acts as them, not as a superuser.
router.post(
  "/chat",
  verifyJWT,
  asyncHandler(async (req, res) => {
    const token =
      req.cookies?.accessToken || req.header("Authorization")?.replace("Bearer ", "");

    const controller = new AbortController();
    res.on("close", () => controller.abort()); // client left -> stop upstream work

    let upstream;
    try {
      upstream = await fetch(new URL("/ai/chat", aiServiceUrl()), {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(req.body ?? {}),
        // a whole tool-calling turn can take a while, but never hang forever
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]),
      });
    } catch (err) {
      if (res.headersSent || res.destroyed) return;
      console.warn(`⚠️  AI chat proxy: ${err.message}`);
      throw new APIerror(503, "The AI assistant is offline right now. Please try again shortly.");
    }
    if (!upstream.body) {
      throw new APIerror(502, "The AI assistant returned an empty response.");
    }

    res.status(upstream.status);
    const type = upstream.headers.get("content-type") || "application/json";
    res.set("Content-Type", type);
    if (type.includes("text/event-stream")) {
      res.set({ "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" });
      res.flushHeaders();
    }
    Readable.fromWeb(upstream.body).on("error", () => res.end()).pipe(res);
  }),
);

// GET /api/v1/ai/feed?limit=&serviceType=&city=&fresh=1  (household; fresh = skip already-swiped workers)
// Learned recommendations from the AI service. If it's down, fall back to the plain
// reliability/rating ordering so the home screen never comes up empty.
router.get(
  "/feed",
  verifyJWT,
  authorizeRoles("household"),
  asyncHandler(async (req, res) => {
    const token = req.cookies?.accessToken || req.header("Authorization")?.replace("Bearer ", "");
    const url = new URL("/ai/feed", aiServiceUrl());
    for (const k of ["limit", "serviceType", "city", "fresh"]) {
      if (typeof req.query[k] === "string") url.searchParams.set(k, req.query[k]);
    }
    try {
      const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
      if (r.ok) return res.status(200).json(new APIresponse(200, await r.json()));
      if (r.status === 400) {
        const body = await r.json().catch(() => ({}));
        throw new APIerror(400, body.message || "Invalid request");
      }
    } catch (err) {
      if (err instanceof APIerror) throw err;
      console.warn(`⚠️  AI feed unavailable, using fallback: ${err.message}`);
    }
    const workers = await searchWorkerProfiles({
      serviceType: typeof req.query.serviceType === "string" ? req.query.serviceType : undefined,
      city: typeof req.query.city === "string" ? req.query.city : undefined,
    });
    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 30);
    // swiped-left workers never come back; with fresh=1 already-swiped ones are skipped too
    const swipes = await Interaction.find({ household_id: req.user.id, type: { $in: ["like", "dislike"] } })
      .select("worker_id type")
      .lean();
    const hide = new Set(
      swipes.filter((s) => s.type === "dislike" || req.query.fresh === "1").map((s) => String(s.worker_id)),
    );
    const pool = workers.filter((w) => !hide.has(String(w.user_id)));
    return res.status(200).json(
      new APIresponse(200, {
        request_id: null,
        model: "fallback",
        items: pool.slice(0, limit).map((w) => ({ ...w, reasons: [], is_new: false })),
      }),
    );
  }),
);

export default router;
