# SahaAI AI service

Express + TypeScript service: RAG retrieval, guarded chatbot (SSE), async review/complaint NLP.
LLM: Groq via LangChain (`@langchain/groq`). Embeddings: local `all-MiniLM-L6-v2` (384-d). Store: MongoDB Atlas Vector Search. Redis: session memory, rate limits, events.

### Run it with the rest of SahaAI

```
cd ai-service
npm install
# .env is pre-filled for local dev (same DB + JWT secret as the main API).
# Add GROQ_API_KEY (free at console.groq.com) to enable chat. Retrieval works without it.
npm run dev                   # http://localhost:4100 — on startup it seeds the FAQ docs and
                              # embeds any worker profile without an embedding (log: "RAG index ready")
npm test                      # 117 tests, no network/DB/Redis needed
npm run test:chat-e2e         # chat end-to-end against a running backend, no Groq key needed

# optional / maintenance
npm run setup:indexes         # Atlas only: creates the two vector indexes (otherwise in-process search is used)
npm run seed:knowledge        # re-sync FAQ docs from src/rag/knowledgeDocs.ts
npm run backfill:embeddings   # re-embed EVERYTHING (e.g. after changing EMBEDDING_MODEL)
```

Redis is optional: leave `REDIS_URL` empty and sessions, rate limits and reliability events run in-process (single instance).

How it plugs in:
- **Frontend -> backend -> AI service.** The chat widget calls `POST /api/v1/ai/chat` on the main API, which authenticates the user and streams the SSE reply from this service. The user's own JWT is forwarded, so every action the bot takes is checked by the main API's own permissions.
- **Backend -> AI service (fire and forget).** Reviews/complaints are sent to `/ai/nlp/analyze` (sentiment/category/severity -> reliability score) and worker profile changes to `/internal/rag/reindex-worker`.
- If this service is down the main app keeps working; the chat widget shows "offline".

## Atlas Vector Search indexes (optional)

Without these indexes — or on a local / self-hosted MongoDB — the service automatically falls back to an
exact in-process cosine search over the stored embeddings (`GET /health` → `rag.search`).

`workerprofiles` -> index `worker_embedding_idx`
```json
{ "fields": [
  { "type": "vector", "path": "embedding", "numDimensions": 384, "similarity": "cosine" },
  { "type": "filter", "path": "service_type" },
  { "type": "filter", "path": "is_verified" }
] }
```
`knowledgedocuments` -> index `knowledge_embedding_idx`
```json
{ "fields": [ { "type": "vector", "path": "embedding", "numDimensions": 384, "similarity": "cosine" } ] }
```

## Endpoints

| Route | Auth | Notes |
|---|---|---|
| `POST /internal/rag/retrieve` | `x-internal-token` | `{target: workers\|knowledge, query, k, filters:{serviceType, city, availability:{day, slot}}}` |
| `POST /ai/chat` | Bearer JWT (`ACCESS_TOKEN_SECRET`) | `{message, sessionId?}` -> SSE `token` / `done` events |
| `POST /internal/rag/reindex-worker` | `x-internal-token` | `{userId}` -> re-embeds that worker profile (`202`) |
| `POST /ai/nlp/analyze` | `x-internal-token` | `{source, sourceId, workerId, text, rating?}` -> `202` immediately |

Route `/ai/*` and `/internal/*` to this service in the gateway.

## Design notes / limits

- Chat is one tool-calling loop. `search_knowledge` and `find_workers` are the RAG route; the rest are action tools that call the gateway **with the caller's own JWT**, so the platform's own authz applies a second time.
- Output moderation runs on the full reply before the first SSE byte, so streaming is chunked playback of the moderated text, not token-by-token from the model.
- Prompt-injection defense is layered (nonce delimiters + system prompt + server-side permission checks). Tests prove the structure and the server-side block; they cannot prove a live model always ignores injected text.
- Attendance tools map to the real API: `get_attendance`, `mark_attendance` (owner only), `request_attendance` (worker only, needs a note) and `respond_attendance_request` (owner only). `create_booking` supports `hourly` (hours + startTime).
- `make_payment` (`/api/v1/payments`) is an **assumed** endpoint: the main API has no payments module yet, so that tool returns a failure and the bot says so.
- All workers with an embedding are searchable (verified ones are not a hard filter any more, so new workers show up immediately); `is_verified` is returned on each card.
- Optional tool parameters are sent to the model as nullable (Groq rejects `null` for plain optional fields with `tool_use_failed`); nulls are stripped before zod validation.
- Availability is free-form JSON on the profile, so it and `city` are post-filters over an over-fetched candidate set (only `service_type`/`is_verified` are Atlas pre-filters). Expected shape: `{ monday: ["morning","evening"], tuesday: true }`. Workers with no availability data are excluded when availability is requested.
- `reliability_score` is assumed 0-100; the recompute formula is in `src/reliability/recompute.ts`.
- Events use Redis pub/sub (at-most-once). If a missed recompute is unacceptable, switch to Redis Streams with a consumer group.
- Moderation and claim checks are regex/rule-based; swap in a moderation model if you need more coverage.
