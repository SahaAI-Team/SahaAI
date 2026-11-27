# SahaAI — Fixes & Test Report

**Date:** 27 Oct 2026  **Scope:** backend API, AI service (RAG / chatbot / NLP), React frontend

## Summary

| Test suite | Before | After |
|---|---|---|
| AI service unit + integration tests | 96 / 96 (but they use fakes, so they missed the live RAG bugs) | **117 / 117** (21 new regression tests) |
| API endpoint test, every route (`npm run test:api`) | **94 / 124** | **124 / 124** |
| Chatbot end-to-end (`npm run test:chat-e2e`): real embeddings, vector search and backend calls | RAG retrieval failed (`503`) | **11 / 11** |
| Frontend compile + browser run (register → login → chat widget → SSE reply) | — | Passes, no console errors |
| Redis mode (sessions, rate limits, reliability events through Redis) | — | 124 / 124 |

## The known bug: "RAG not working / chatbot seems offline"

Five separate causes added up to this. All are fixed.

| # | Root cause | Effect | Fix |
|---|---|---|---|
| 1 | **Vector search only worked with Atlas `$vectorSearch` and a ready index.** On a local MongoDB, a cluster without the indexes, or while an index was building, `$vectorSearch` threw an error (local) or **silently returned 0 results** (Atlas, missing index). | `/internal/rag/retrieve` returned 503. In chat, `search_knowledge` and `find_workers` failed or found nothing. | `ai-service/src/rag/mongoVectorStore.ts`: uses Atlas when it works. If it errors, or returns nothing while embedded documents exist, it switches to an exact **in-process cosine search** over the stored embeddings. `/health` shows which mode is active. |
| 2 | **The "no false success claims" guardrail rewrote correct knowledge answers.** Its regex matched ordinary policy sentences such as "the booking **is confirmed** once accepted", "attendance **is recorded** by the owner" and "after a booking **is marked** completed". | Correct RAG answers were replaced with *"I wasn't able to complete that action, so nothing has been changed."* | `ai-service/src/chat/guardrails/claims.ts`: it now only flags claims that something just happened for this user ("I've booked…", "your booking is confirmed", "successfully", "all set"). Conditional or explanatory sentences are ignored. Every original guardrail test still passes, and 12 new cases were added. |
| 3 | **Nothing was embedded unless three manual scripts were run in order.** Maids added with `npm run seed` never got embeddings, and the FAQ wasn't loaded unless `seed:knowledge` was run. | Worker recommendations and FAQ answers came back empty. | New `ai-service/src/rag/indexing.ts`: on startup the service seeds or updates the FAQ docs and embeds every profile without an embedding, in the background. The scripts now reuse the same code. |
| 4 | **Workers had to be `is_verified: true` to be searchable.** Signup never sets that flag. | Every worker who registered through the app was invisible to the assistant. | The verified-only filter is removed. `is_verified` is still returned and shown as a badge. |
| 5 | **The AI service crashed at startup if MongoDB wasn't reachable straight away** (top-level `await mongoose.connect`), and the widget **disabled itself permanently** after one failed status check. | The chat widget showed "Offline right now" until a full page reload, with no reason given. | `ai-service/src/server.ts` now starts the HTTP server first and reconnects to MongoDB with backoff. `/health` reports `mongo`, `llm` and `rag` readiness. The backend's `/ai/status` passes those details through. The widget re-checks every 15 s, recovers by itself, and shows the reason ("database connecting", "AI model key not configured", "warming up"). |

### Related LLM fixes

| Problem | Fix |
|---|---|
| Models (gpt-oss in particular) often send `null` for optional tool arguments. **Groq validates tool calls on its side and rejects the whole reply with `400 tool_use_failed`.** The user then got the generic "I'm having trouble" message, which is very likely for `find_workers` because it has four optional filters. | Optional parameters are declared as nullable in the schema sent to the model (`nullableOptionals` in `infra/llm.ts`). Nulls are removed before the strict zod validation (`agent.ts`). A failed call is retried once. |
| Every LLM failure looked the same to the user. | Errors are classified. An invalid or revoked key gives *"…GROQ_API_KEY is missing, invalid or revoked…"*, a rate limit gives *"busy, try again in a minute"*, and the log records the error type. |
| With no LLM available, the reliability score never updated after a new review. | When the model itself is unavailable, the service still recomputes the reliability score from the new star rating. |

## Round 2: "RAG still not working" (27 Oct 2026)

| # | Root cause | Effect | Fix |
|---|---|---|---|
| 6 | The success-claim guardrail still matched **tables and numbered steps**, e.g. `\| Accepted \| Your booking is confirmed \|` or `2. The worker accepts → your booking is confirmed`. gpt-oss formats help answers this way a lot. | Correct FAQ answers were replaced with *"I wasn't able to complete that action…"*. | `chat/guardrails/claims.ts`: when the reply is based on `search_knowledge` and no action was attempted, table rows and list items count as explanation. First-person claims ("I've booked…") and plain sentences are still checked. |
| 7 | The system prompt **never told the model to use the knowledge base**, and it hard-coded the attendance rules. | The model often answered from memory or from the prompt instead of calling `search_knowledge`, so the FAQ was never used. | `chat/systemPrompt.ts` + `chat/tools.ts`: policy and how-to questions must call `search_knowledge` first and answer only from what it returns. |
| 8 | Worker search **city filter was exact-match only**, applied after taking the top 80 by similarity. | "Pune" missed "Pune, Maharashtra", and city matches could fall outside the top 80. | `rag/retriever.ts` + `rag/mongoVectorStore.ts`: the city is a contains match, pre-filtered in the database in local mode, with a wider fetch in Atlas mode. |
| 9 | **Workers with no availability set were excluded** whenever a day was mentioned. The signup and profile UI never asks for availability. | "A maid for Monday" returned nobody except the seeded maids. | An unknown schedule no longer excludes a worker. Only a schedule that rules out that day or slot does. |

New regression tests are in `ai-service/tests/unit/fixes.test.ts`.

## Backend bugs found by the endpoint test (and fixed)

| Area | Bug (before) | Fix |
|---|---|---|
| **Booking status** | No state machine. A worker could mark a *pending* booking completed or accept a *cancelled* one, and a household could cancel *completed* or *rejected* bookings. This contradicted both the UI and the knowledge base. | A transition table in `booking-controller.js`: `pending→accepted/rejected` (worker), `accepted→completed` (worker), `pending/accepted→cancelled` (household). |
| **Complaints privacy** | `GET /complaints/worker/:id` let any household read every complaint against any worker. | Only that worker or an admin can use it. Households use `/complaints/my`. |
| Complaints | An invalid `workerId` caused a 500. A complaint could be filed against a non-worker or against a booking with a different worker. | ID validation (400), worker must exist (404), booking must match the worker (400). |
| **Worker search** | `?city=(Pune` caused a 500 (user input used as a regular expression, which also allows ReDoS). An invalid `serviceType` silently returned `[]`. | The input is escaped, and an invalid service type returns 400. |
| Worker profile update | No validation on update: `service_type: "plumber"` and negative rates were saved. | `runValidators: true`, `min: 0` on rate and experience, explicit checks, skills normalised. |
| Bookings | An invalid `startDate` caused a 500, and `endDate` before `startDate` was accepted. | Date validation (400). |
| Reviews | `rating: "abc"` or `4.5` was accepted or caused a 500. An invalid worker id in `GET /reviews/worker/:id` caused a 500. | Rating must be an integer from 1 to 5; invalid ids return 400. |
| Auth | Any email format and any password length (e.g. "123") were accepted. A refresh token could be reused when it was rotated within the same second (identical JWT). | Email format check and a 6-character minimum (matching the signup form). Refresh tokens carry a unique `jti`. |
| **Error handling** | Mongoose `CastError` / `ValidationError` / duplicate key and malformed JSON all returned 500 with a stack trace. Unknown routes returned an HTML page. | `error-middleware.js` maps these to 400 / 409 / 413. Unknown routes return a JSON 404. |
| Express 5 | `req.body` is `undefined` when no JSON body is sent, so `const {…} = req.body` crashed with a 500 in 6 handlers. | `req.body ?? {}` everywhere. |
| Admin | There was no way to create an admin, so the Admin › Complaints page was unusable. | `npm run create-admin`. |
| AI proxy | No timeout on the upstream chat call. | 120 s timeout and a clear 503 message. |

## Files changed

**Backend:** `src/app.js`, `src/middlewares/error-middleware.js`, `src/controllers/{auth,booking,attendance,feedback,worker-profile}-controller.js`, `src/models/worker-profile-model.js`, `src/routes/ai-router.js`, `src/utils/{constraints,token,ai-client}.js`, `package.json`
**New:** `scripts/api-test.js`, `scripts/create-admin.js`, `.env.example`, `.gitignore`, `README.md`, `FIXES_REPORT.md`

**AI service:** `src/server.ts`, `src/app.ts`, `src/deps.ts`, `src/infra/llm.ts`, `src/chat/{agent,routes}.ts`, `src/chat/guardrails/claims.ts`, `src/nlp/{analyzer,service}.ts`, `src/rag/mongoVectorStore.ts`, `scripts/{setup-indexes,seed-knowledge,backfill-embeddings}.ts`, `.env.example`, `README.md`, `package.json`
**New:** `src/rag/indexing.ts`, `src/rag/knowledgeDocs.ts`, `scripts/chat-e2e.ts`, `tests/unit/fixes.test.ts`

**Frontend:** `src/components/ChatWidget.jsx`

## ⚠️ Action needed: secrets

`.env` and `ai-service/.env` in the zip contain a **real Groq API key** and **MongoDB Atlas credentials** (`temp:temp123`). Anyone who receives the zip can use them.

1. **Revoke the Groq key** at console.groq.com and create a new one.
2. **Change the Atlas database user's password**, and restrict *Network Access* to your own IP.
3. Replace `change_this_access_secret`, `change_this_refresh_secret` and the internal token with long random strings.
4. Share `.env.example`, never `.env`. A `.gitignore` is now included.

## How it was tested, and its limits

The sandbox had no internet access, so testing worked as follows:

- **MongoDB:** an in-memory MongoDB wire-protocol server stood in for a real database. It behaves like a *non-Atlas* server, which is exactly the case that broke RAG. The real backend, the real Mongoose models and the real AI service ran against it.
- **Embeddings:** the real MiniLM model, from the copy already cached in `ai-service/node_modules`.
- **LLM:** Groq couldn't be reached from the sandbox. Chat was tested with a scripted stand-in for the model, which drives the real agent loop, tools, guardrails and backend calls. The Groq-specific fixes (nullable tool arguments, error classification and retry) are covered by unit tests but were **not** run against live Groq.
- **Atlas:** the `$vectorSearch` path itself wasn't run. Both failure modes that trigger the fallback (an error, or 0 results while embedded documents exist) are handled.
- **Platform:** the bundled `node_modules` are Windows builds. The frontend was compiled with esbuild and the vitest suite ran through a small compatibility runner, because Vite's Linux Rollup binary couldn't be downloaded. On your machine, run `npm test` (ai-service) and `npm run build` (frontend) as usual.

**Recommended check on your machine:** start all three services, open `http://localhost:4100/health` and confirm `"state":"ready"`, run `npm run test:api`, then ask the assistant *"How does hourly booking work?"* and *"Find me a maid in Pune with deep cleaning experience"*.
