# SahaAI — Developer guide

> The project overview, screenshots and feature tour are in the [main README](../README.md). This guide has the detailed setup, environment variables, API reference, testing and troubleshooting.

> ## 🚀 SahaAI v2
> Android app + installable web app · English / हिंदी / मराठी · hybrid BM25 + vector RAG · booking time slots ·
> trust & safety ML · learned "Recommended for you" feed · nginx load balancer — all on free services.
> **See [UPGRADE_REPORT.md](../UPGRADE_REPORT.md)** for the architecture, results and how to run each part.


SahaAI connects households with domestic workers (maids, cooks, babysitters, caregivers, drivers).
Households find and book workers, track attendance, leave reviews and file complaints; workers
manage their profile and bookings. An AI assistant answers questions about the platform (RAG over
an FAQ knowledge base), recommends workers by semantic search, and can act on the user's behalf
(book, check attendance, review) with the user's own permissions.

```
┌────────────────────┐   REST + cookies   ┌──────────────────────┐   SSE proxy (user's JWT)   ┌───────────────────────────┐
│  React frontend    │ ─────────────────▶ │  Backend API         │ ─────────────────────────▶ │  AI service (TypeScript)  │
│  Vite · :5173      │                    │  Express 5 · :3000   │ ◀───────────────────────── │  Express 5 · :4100        │
└────────────────────┘                    │  auth, workers,      │   tool calls (user's JWT)  │  RAG · chatbot · NLP      │
                                          │  bookings, attendance│                            │  MiniLM embeddings (local)│
                                          │  reviews, complaints │ ── fire-and-forget ──────▶ │  Groq LLM (LangChain)     │
                                          └─────────┬────────────┘   NLP analyze / reindex    └────────────┬──────────────┘
                                                    │            MongoDB (shared database)                 │
                                                    └──────────────────────┬───────────────────────────────┘
                                                                           ▼
                                                     MongoDB (Atlas or local) · optional Redis
```

## Tech stack

| Part | Stack |
|---|---|
| Frontend (`sahaai-frontend/`) | React 18, Vite 6, React Router 6, Axios, Framer Motion, lucide-react, hand-written CSS |
| Backend (`./`, `src/`) | Node.js, Express 5, Mongoose 9, JWT (access + refresh), bcryptjs, cookie-parser |
| AI service (`ai-service/`) | TypeScript, Express 5, LangChain + Groq (`openai/gpt-oss-120b`), `@huggingface/transformers` (all-MiniLM-L6-v2, 384-d, runs locally), MongoDB Atlas Vector Search **or** built-in in-process vector search, optional Redis, zod |
| Database | MongoDB (one database, `sahaai`, shared by backend and AI service) |

## Features

- **Accounts & roles** — household, worker and admin; JWT access token + rotating refresh token (httpOnly cookie).
- **Worker profiles** — service type, skills, bio, experience, hourly rate, city/area, availability; public search with filters.
- **Bookings** — one-time, recurring (daily/weekly/monthly) and hourly (rate snapshot + estimated cost); enforced status flow:
  `pending → accepted | rejected` (worker), `accepted → completed` (worker), `pending | accepted → cancelled` (household).
- **Attendance** — the owner marks days present/absent; a worker can request a day with a note when the owner wasn't home; the owner approves/rejects; monthly summary with hours and amount due.
- **Salary, calculated live from attendance** — every booking carries an agreed salary that the worker sees before accepting: per hour, per visit, or a monthly salary with paid leaves. Earnings update the moment the owner marks a day (pushed live to both sides) and roll over every day at midnight IST. Details: [Salary & payments](#salary--payments-razorpay).
- **Payments with Razorpay** — the household pays the balance due from the booking page (UPI, card, netbanking, wallet). The server creates the order and verifies Razorpay's signature, webhooks confirm payments and refunds, and cash paid outside the app can be recorded.
- **Reviews & complaints** — one review per completed booking (updates average rating); complaints with an admin workflow `open → reviewing → resolved`.
- **AI assistant** (chat widget, streamed over SSE)
  - **RAG knowledge answers** from FAQ/policy docs (`ai-service/src/rag/knowledgeDocs.ts`).
  - **Worker recommendations** by semantic search + filters (service, city, day/slot), re-ranked by similarity, reliability and recency, shown as cards.
  - **Actions** via tools (bookings, attendance, reviews) executed with the user's own JWT, so the backend's permissions always apply.
  - Guardrails: input sanitising, prompt-injection boundaries, role-based tool permissions, PII masking, output moderation, "no false success claims", rate limiting.
- **NLP analysis** of reviews/complaints (sentiment, category, severity) feeding a 0–100 **reliability score**.

## Quick start

Prerequisites: **Node.js 20+** (22 LTS recommended) and a **MongoDB** — either a MongoDB Atlas cluster or a local `mongod` (both work; see [RAG on Atlas vs local MongoDB](#rag-on-atlas-vs-local-mongodb)). Redis is optional.

```bash
# 1. Backend API  (folder: "node template")
npm install
cp .env.example .env            # then edit MONGODB_URI and the secrets
npm run seed                    # optional: 18 sample maids, password = SEED_MAID_PASSWORD in .env
npm run create-admin            # optional: admin@sahaai.local, password = ADMIN_PASSWORD in .env
npm run dev                     # http://localhost:3000

# 2. AI service  (new terminal)
cd ai-service
npm install
cp .env.example .env            # same MONGODB_URI, ACCESS_TOKEN_SECRET and INTERNAL_SERVICE_TOKEN as the backend
                                # + GROQ_API_KEY from https://console.groq.com (free)
npm run dev                     # http://localhost:4100

# 3. Frontend  (new terminal)
cd sahaai-frontend
npm install
cp .env.example .env            # VITE_API_URL=http://localhost:3000/api/v1
npm run dev                     # http://localhost:5173
```

On first start the AI service **automatically** seeds the FAQ knowledge base and embeds every worker
profile that has no embedding yet (watch for `RAG index ready` in its log). The old manual steps
(`setup:indexes`, `seed:knowledge`, `backfill:embeddings`) still exist but are no longer required.

Check everything is wired up:

```bash
curl http://localhost:4100/health          # {"status":"ok","mongo":"connected","llm":"groq","rag":{"index":{"state":"ready",...}}}
curl http://localhost:3000/api/v1/ai/status
```

## Environment variables

**Backend — `.env`** (see `.env.example`)

| Variable | Purpose |
|---|---|
| `PORT` | API port (default 3000) |
| `CORS_ORIGIN` | Comma-separated allowed origins (default `http://localhost:5173`) |
| `MONGODB_URI`, `MONGODB_DB` | MongoDB connection and database name (default `sahaai`) |
| `ACCESS_TOKEN_SECRET`, `ACCESS_TOKEN_EXPIRY` | JWT access token (must equal the AI service's `ACCESS_TOKEN_SECRET`) |
| `REFRESH_TOKEN_SECRET`, `REFRESH_TOKEN_EXPIRY` | JWT refresh token |
| `AI_SERVICE_URL` | Where the AI service runs (default `http://localhost:4100`) |
| `INTERNAL_SERVICE_TOKEN` | Shared secret for backend → AI service calls (≥ 16 chars, must match) |
| `APP_TIMEZONE` | timezone for "today" in attendance and salary (default `Asia/Kolkata`) |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Razorpay API keys (`rzp_test_…` for free test mode). Empty = online payments off |
| `RAZORPAY_WEBHOOK_SECRET` | secret of the Razorpay webhook → `/api/v1/payments/webhook` (optional, recommended) |
| `LIVE_CHANGE_STREAMS` | `true` with several API replicas on a MongoDB replica set, so live salary updates cross replicas |
| `SALARY_DAILY_JOB` | `false` to disable the midnight salary roll-over job |

**AI service — `ai-service/.env`**

| Variable | Purpose |
|---|---|
| `PORT` | default 4100 |
| `MONGODB_URI`, `MONGODB_DB` | **same database** as the backend |
| `ACCESS_TOKEN_SECRET` | same as backend (verifies users' JWTs) |
| `INTERNAL_SERVICE_TOKEN` | same as backend |
| `GATEWAY_BASE_URL` | backend URL the assistant's tools call (default `http://localhost:3000`) |
| `GROQ_API_KEY`, `GROQ_MODEL` | LLM for chat + NLP. Without a key, retrieval still works and chat says it isn't configured |
| `EMBEDDING_MODEL` | default `Xenova/all-MiniLM-L6-v2` (downloaded once, then cached) |
| `REDIS_URL` | optional; empty = in-process sessions, rate limits and events (single instance) |
| `CHAT_RATE_LIMIT_PER_MIN` | default 20 |

**Frontend — `sahaai-frontend/.env`**: `VITE_API_URL` (default `http://localhost:3000/api/v1`).

## RAG on Atlas vs local MongoDB

- **MongoDB Atlas with vector indexes** (`npm run setup:indexes` in `ai-service/`): searches use `$vectorSearch`.
- **Anything else** (local `mongod`, Atlas without the indexes, or an index that is still building): the service
  detects it on the first query, logs `Atlas $vectorSearch unavailable … using in-process vector search`, and runs an
  exact cosine search over the stored embeddings instead. Results are equivalent; it is fine for thousands of profiles.

`GET /health` shows which one is in use (`rag.search.workers` / `rag.search.knowledge` = `atlas` or `local`).

## Salary & payments (Razorpay)

![Attendance and live salary on a booking](screenshots/10-salary-attendance-household.png)

**Agreed pay.** The household offers a salary while booking. The form suggests one from the worker's hourly rate × visit length:

| Pay type | For | How it's earned |
|---|---|---|
| `per_visit` | one-time and recurring bookings | each day marked **present** earns the visit amount |
| `hourly` | hourly bookings | hours on each present day × rate (the owner can adjust the hours when marking) |
| `monthly` | repeating bookings | one day = monthly salary ÷ scheduled days in that month. The first *N* absences each month (**paid leaves**) are paid; further absences are deducted day by day |

The worker sees the offer before accepting. After acceptance it's fixed (`409` if the household tries to change it), so a worker can't be paid less than agreed. Older bookings without terms fall back to their hourly rate, or the household can set terms once.

**Live calculation.** `GET /bookings/:id/salary?month=` recomputes from attendance and payments on every request (`src/utils/salary.js`, pure functions with unit tests). It returns:
- earned so far and the projection for the month
- the value of one day, paid leaves used and deductions
- days present, absent, not yet marked and upcoming
- amount paid, balance due and any advance
- a day-by-day breakdown with a running total

Days not yet marked aren't paid until the owner marks them. A booking that starts mid-month, or is completed or cancelled, only accrues for its own days. "Today" is taken in `APP_TIMEZONE` (default `Asia/Kolkata`), so a server running in UTC still rolls over at Indian midnight.

**Real time.**
- When attendance or a payment changes, both parties get a `salary` event over **Server-Sent Events** (`GET /live`). Open salary panels and the Earnings page refresh in well under a second, with a 30-second polling fallback.
- A **daily job** recomputes every active booking just after midnight and stores a snapshot in `salarystatements` (`src/jobs/daily-salary.js`), refreshing the previous month too during the first 3 days.
- With several API replicas, set `LIVE_CHANGE_STREAMS=true` on Atlas so replicas forward each other's changes through MongoDB change streams.

**Paying with Razorpay** (Standard Checkout; test mode is free):
1. Household taps **Pay ₹X** → `POST /payments/order`. The server computes the amount due (a client can't choose a larger amount) and creates a Razorpay order through the REST API. No SDK dependency is needed.
2. `checkout.js` collects the payment (UPI / card / netbanking / wallet).
3. `POST /payments/verify` checks `HMAC_SHA256(order_id|payment_id, key_secret)` with a constant-time compare, then marks the payment paid. Verification is idempotent and safe if it races the webhook.
4. **Webhook** `POST /payments/webhook` (raw body, `X-Razorpay-Signature` = HMAC of the body with the webhook secret) handles `payment.captured`, `order.paid`, `payment.failed` and `refund.processed`, so a payment is recorded even if the browser closes mid-checkout.
5. **Cash** paid outside the app: `POST /payments/cash`. Workers see every payment; abandoned checkouts are hidden from them.

**Set up (5 minutes, free):**
1. Sign up at <https://dashboard.razorpay.com>, stay in **Test mode** → *Settings → API Keys → Generate key*.
2. In `.env`: `RAZORPAY_KEY_ID=rzp_test_…` and `RAZORPAY_KEY_SECRET=…`. Restart. The log shows `💳 Razorpay TEST mode`.
3. Pay with Razorpay's test UPI ID `success@razorpay` or a test card from <https://razorpay.com/docs/payments/payments/test-card-upi-details/>.
4. *(Optional)* Webhook: Razorpay must be able to reach your API. Locally, use a free tunnel such as `cloudflared tunnel --url http://localhost:3000`. Then go to *Settings → Webhooks*, set the URL to `https://<tunnel>/api/v1/payments/webhook`, pick the events above, choose a secret, and put the same value in `RAZORPAY_WEBHOOK_SECRET`.

> Money collected through Razorpay goes to the account that owns the keys (the platform). Paying workers' bank accounts automatically needs **Razorpay Route** (linked accounts, KYC), which is not part of this build. Without Razorpay keys the app still works: salary is calculated and cash payments can be recorded.

## API reference

Base URL `http://localhost:3000/api/v1`. Responses are `{ statusCode, data, message, success }`; errors are
`{ success: false, message, errors }`. Auth = `Authorization: Bearer <accessToken>` (or the `accessToken` cookie).

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/healthcheck` | public | |
| POST | `/auth/register` | public | `fullName, email, password (≥6), phone?, role? (household\|worker)` |
| POST | `/auth/login` | public | returns `user, accessToken, refreshToken` + cookies |
| POST | `/auth/refresh-token` | public | refresh token from cookie or body; rotates it |
| POST | `/auth/logout` | logged in | clears cookies + stored refresh token |
| GET | `/auth/me` | logged in | current user |
| GET | `/workers` | public | `?serviceType=&city=&minExperience=&maxHourlyRate=` |
| GET | `/workers/:id` | public | profile id |
| POST / PATCH | `/workers/profile` | worker | create / update own profile |
| GET | `/workers/me/profile` | worker | own profile |
| POST | `/bookings` | household | `workerId, serviceType, startDate, scheduleType?, frequency?, hours?, startTime?, endDate?, notes?` |
| GET | `/bookings/my` | household, worker | caller's bookings |
| GET | `/bookings/:id` | party to booking | |
| PATCH | `/bookings/:id/status` | party to booking | see the status flow above |
| GET | `/bookings/:id/attendance?month=YYYY-MM` | party to booking | records + summary |
| PUT | `/bookings/:id/attendance` | household (owner) | `date, status (present\|absent), hours?, note?` |
| POST | `/bookings/:id/attendance/request` | worker | `date, note` |
| PATCH | `/bookings/:id/attendance/:date/request` | household (owner) | `decision (approve\|reject), hours?, note?` |
| GET | `/bookings/attendance/requests` | household | open requests from workers |
| POST | `/reviews` | household | `bookingId, rating (1–5 integer), comment?` — booking must be completed |
| GET | `/reviews/worker/:workerId` | public | worker's **user** id |
| POST | `/complaints` | household | `workerId, description, bookingId?` |
| GET | `/complaints/my` | logged in | complaints the caller raised |
| GET | `/complaints/worker/:workerId` | that worker, admin | |
| PATCH | `/complaints/:id/status` | admin | `open\|reviewing\|resolved` |
| GET | `/bookings/:id/salary?month=YYYY-MM` | party to booking | live salary from attendance (see above) |
| PATCH | `/bookings/:id/pay-terms` | household | `payType (hourly\|per_visit\|monthly), payRate, paidLeaves?` — while pending (or once on older bookings) |
| GET | `/salary/summary?month=` | household, worker | earnings (worker) / dues (household) across bookings + recent payments |
| GET | `/live` | logged in | `text/event-stream`: `salary` events `{ bookingId, month, reason }` |
| GET | `/payments/config` | logged in | `{ razorpay: { enabled, key_id, test_mode, webhook }, cash_enabled }` |
| POST | `/payments/order` | household | `bookingId, month?, amount?` (≤ balance due) → Razorpay order + checkout options |
| POST | `/payments/verify` | household | `razorpay_order_id, razorpay_payment_id, razorpay_signature` |
| POST | `/payments/:id/failed` | household | checkout reported a failure / was closed |
| POST | `/payments/cash` | household | `bookingId, amount, month?, note?` |
| GET | `/payments/booking/:bookingId` | party to booking | payment history |
| GET | `/payments/my?month=` | household, worker | caller's payments |
| POST | `/payments/webhook` | Razorpay | signed with `RAZORPAY_WEBHOOK_SECRET` |
| GET | `/ai/status` | public | `{ online, database, llm, rag }` |
| POST | `/ai/chat` | logged in | `{ message, sessionId? }` → `text/event-stream` (`token`, `workers`, `done`) |

AI service (internal, `x-internal-token` header): `POST /internal/rag/retrieve`, `POST /internal/rag/reindex-worker`,
`POST /ai/nlp/analyze`; plus `GET /health` and `POST /ai/chat` (Bearer JWT). Details in `ai-service/README.md`.

## Testing

```bash
# AI service unit + integration tests (no network/DB needed)
cd ai-service && npm test

# Full API test — every endpoint, against a RUNNING backend + AI service (creates its own test users)
npm run create-admin      # once, so the admin checks can log in
npm run test:api          # prints ✓/✗ per check (incl. 46 salary + Razorpay checks)
npm run test:unit         # salary rules, Razorpay signatures, time slots (node:test)

# Chatbot end-to-end without a Groq key: real embeddings, vector search and backend calls,
# with a scripted stand-in for the LLM
cd ai-service && npm run test:chat-e2e
```

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Chat widget says **"Offline right now"** | The AI service isn't reachable at `AI_SERVICE_URL`. Start it (`cd ai-service && npm run dev`) — the widget re-checks every 15 s and recovers by itself. |
| Widget says **"Starting up (database connecting)…"** | AI service is up but can't reach MongoDB yet — check `MONGODB_URI` and Atlas *Network Access* (IP allow-list). It retries automatically. |
| Widget says **"Limited: AI model key not configured"** | Set `GROQ_API_KEY` in `ai-service/.env` and restart. |
| Reply: *"can't sign in to its language model"* | The Groq key is invalid or revoked — create a new one at console.groq.com. |
| Worker search / FAQ answers come back empty | Check `GET :4100/health` → `rag.index.state` should be `ready`. If `failed`, the error is in `rag.index.error` (usually the embedding model couldn't download — needs internet once). |
| `401` from `/ai/chat` | `ACCESS_TOKEN_SECRET` differs between backend and AI service. |
| Reviews/complaints never get analysed | `INTERNAL_SERVICE_TOKEN` differs between the two `.env` files, or no `GROQ_API_KEY`. |

## Project structure

```
node template/
├─ src/                       Backend API (Express 5 + Mongoose)
│  ├─ app.js, index.js        app setup / entry point
│  ├─ controllers/            auth, worker-profile, booking, attendance, feedback, healthcheck
│  ├─ models/                 user, worker-profile, booking, attendance, feedback (review + complaint)
│  ├─ routes/                 one router per module + ai-router (status + SSE chat proxy)
│  ├─ middlewares/            verifyJWT / authorizeRoles, error handler
│  └─ utils/                  ApiError/ApiResponse, tokens, validation constants, AI client
├─ scripts/                   seed-maids.js, create-admin.js, api-test.js
├─ ai-service/                RAG + chatbot + NLP (TypeScript)
│  ├─ src/chat/               agent loop, tools, system prompt, guardrails, SSE route
│  ├─ src/rag/                retriever, re-ranker, vector store (Atlas + local fallback), indexing, FAQ docs
│  ├─ src/nlp/                review/complaint analyzer
│  ├─ src/reliability/        reliability score recompute
│  ├─ scripts/                setup-indexes, seed-knowledge, backfill-embeddings, chat-e2e
│  └─ tests/                  vitest unit + integration tests
└─ sahaai-frontend/           React app (pages, components, context, styles)
```

## Security notes

- Never commit real `.env` files. Use long random values for `ACCESS_TOKEN_SECRET`, `REFRESH_TOKEN_SECRET` and `INTERNAL_SERVICE_TOKEN` in any shared deployment.
- Admin accounts can't be created through signup — use `npm run create-admin`.
- Set `NODE_ENV=production` in production (secure cookies, no stack traces in error responses).
