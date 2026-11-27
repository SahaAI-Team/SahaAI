# SahaAI v2 — Upgrade Report

**Date:** 5 Nov 2026. **Scope:** Android app and PWA, multilingual support (English, Hindi, Marathi), hybrid BM25 + vector RAG, booking time slots, trust & safety ML, a learned recommendation feed, and an nginx load balancer.
**Constraint:** free services only. Everything below runs on open-source software and free tiers: MongoDB Atlas M0, the Groq free tier, nginx, Redis, Capacitor, scikit-learn and transformers.js.

> **Data honesty.** The app has almost no real reviews, complaints or interactions yet, so the trust & safety and recommendation models are trained and evaluated on **synthetic data**. This is stated in every report file (`ml/reports/*.json`) and in the model files themselves (`"trained_on": "synthetic"`). The pipelines retrain on real data with one flag once it exists (see §8).

---

## 1. Architecture

```
            Android app (Capacitor) ─┐
   Browser / installable PWA ────────┼──► nginx :8080  (static React build + load balancer, rate limits)
                                     │      ├── /api/…        → api_pool  (N × Express API, least_conn, passive health checks)
                                     │      └── /api/v1/ai/chat (SSE: unbuffered, no retry on another replica)
                                     │
   Express API ×N ── :8081 (internal) ──► ai_pool (N × AI service)
                                               ├── Hybrid RAG: BM25 (in-process) + vectors (Atlas $vectorSearch / fallback), RRF fusion
                                               ├── Chat agent (Groq LLM + tools), guardrails in en/hi/mr
                                               ├── Trust & safety: text classifier + fake-review GBDT  (JSON models, hot-reloaded)
                                               └── Recommender: 14 features → GBDT P(book) → exploration → diversity
   Redis (shared sessions, rate limits, events)          MongoDB Atlas (shared by API + AI service)
```

Models are trained in Python (scikit-learn) and **exported to JSON**. The Node AI service evaluates them directly, so there is no Python server and no paid inference API in production. Every exported file carries `checks`: sample inputs with scikit-learn's outputs. The TypeScript tests replay these and match scikit-learn to 6–9 decimal places.

---

## 2. Android app + installable web app (PWA)

| | What | Where |
|---|---|---|
| Android | Capacitor 6 wraps the same React build into an APK. App id `in.sahaai.app`, opens straight into the app, hardware back button, dark status bar | `sahaai-frontend/capacitor.config.json`, `src/lib/native.js` |
| PWA | Web manifest, icons (incl. maskable), service worker: cache-first for hashed assets, network-first for pages with offline shell, **API never cached** | `public/manifest.webmanifest`, `public/sw.js`, `src/lib/pwa.js` |
| Auth in the app | Inside the app the page and the API are on different origins, so the SameSite cookie isn't sent. The refresh token is now also stored locally and sent in the request body, which the API already accepted. CORS allows `https://localhost` and `capacitor://localhost` | `src/lib/api.js`, `src/app.js` |

Build an APK: [README → Android app](#how-to-run).

## 3. Multilingual: English, हिंदी, मराठी

- **First-launch language picker**: large buttons in each language's own script, each with a 🔊 button that reads the choice aloud, so it works even if you can't read English. A language choice is also part of registration. The choice is saved on the account (`preferred_language`) and applied on any device at login.
- **Translated screens**: every worker screen, the household screens and the landing page, **356 strings × 3 languages**. Dates, times and ₹ amounts use the language's locale (Marathi shows Devanagari digits). Includes a Noto Sans Devanagari font.
- **`npm run check:i18n`** runs before every build. It fails if any key used in the code is missing, if a language has a missing or extra key, or if `{placeholders}` differ between languages.
- **Voice**:
  - **read aloud** (🔊) on assistant replies and on booking details
  - **voice input** (🎤) in the chat, using the free on-device Web Speech API (`src/lib/speech.js`)
- **The assistant answers in the user's language.** The app sends its language with each message, the system prompt names it, and Hinglish is answered in Hinglish. Error messages are localised.
- **Multilingual retrieval**:
  - Embeddings switched to `paraphrase-multilingual-MiniLM-L12-v2` (384 dimensions, so the Atlas index is unchanged). A Hindi question matches an English or Marathi document.
  - Vectors record which model made them. Changing the model **re-embeds everything automatically** at startup.
  - The FAQ is written in all three languages (15 topics × 3). Retrieval returns one copy per topic, preferring the user's language.
- **Guardrail in Hindi and Marathi.** The "false success claim" check now recognises completed-action forms ("बुकिंग कन्फर्म हो गई", "विनंती पाठवली", "booking ho gayi"). It does **not** flag the habitual forms FAQ answers use ("पक्की हो जाती है", "रद्द केले जाऊ शकत नाही"). There are 20 test cases.

## 4. Hybrid RAG: BM25 + vectors

- **BM25 written from scratch** (`ai-service/src/rag/bm25.ts`, k1 = 1.2, b = 0.75). Its tokenizer works across scripts: Devanagari words keep their vowel signs, there are stopword lists for en/hi/mr/Hinglish, and a light English stemmer. Each replica keeps its own index and rebuilds it every 60 s or after profile edits.
- **Reciprocal Rank Fusion** (k = 60) merges the BM25 and vector rankings without calibrating their scores. The fused score feeds the existing reranker (similarity, reliability, recency).
- **More robust**: if the embedding model can't load, hybrid mode **falls back to BM25 alone** instead of failing, and `/health` shows `rag.vectorError`. This was the original "RAG not working" failure mode. BM25 also serves requests while the model is still loading.
- `RAG_MODE=hybrid|vector|lexical` lets you run ablations.
- **Evaluation**: `npm run eval:rag` runs 48 hand-written questions (19 en, 13 hi, 10 mr, 6 Hinglish) against the FAQ. It reports Recall@1/3/5, MRR and nDCG@5 per mode and language and writes `eval/results-rag.json`.

| Mode (measured here) | n | R@1 | R@3 | MRR | nDCG@5 |
|---|---|---|---|---|---|
| BM25 only | 48 | 75.0% | 95.8% | 0.856 | 0.888 |
| Vector / Hybrid | 48 | *run `npm run eval:rag` on your machine (needs the model download)* | | | |

## 5. Booking time slots

- **Every booking has a daily window** (`start_time`–`end_time`). Hourly bookings derive the end from start time + hours, and must finish before midnight.
- **Presets** (morning 07–11, afternoon 12–16, evening 17–21) or a custom time.
- **Clash detection**:
  - Bookings occur by schedule: one-time; daily; weekly (same weekday); monthly (same date).
  - Two bookings clash if they share an occurring date within 400 days *and* their windows overlap. Touching windows don't clash.
  - A new booking that clashes with an **accepted** one is refused with 409. A worker can't **accept** two overlapping bookings.
- **Availability**: workers set days × slots on their profile with a tap grid. Bookings outside them are refused, and every weekday a daily booking covers is checked. Workers who never set availability aren't blocked.
- **Busy times**: `GET /bookings/worker/:id/busy?date=` returns the worker's taken windows without any household details. The booking form shows them and warns before sending.
- **The assistant books with times**: the `create_booking` tool takes `startTime`/`endTime`, and the FAQ explains slots.
- **Tests**: 26 pure-logic assertions in `tests/schedule.test.js` (`npm run test:unit`), plus new cases in `npm run test:api`.

## 6. Trust & safety ML

**Policy (ML first, LLM only when needed).** Every review and complaint gets a classifier label: free, about 1 ms, works offline. The LLM is consulted only when the classifier is unsure (confidence < 0.55) or the case looks serious (severity ≥ 0.6), so most LLM calls are avoided. **Safety guards** can only *raise* severity: words like "left the baby alone", "गायब" or "दारू" force a serious floor whatever the model says. If there's no LLM key at all, everything still works on ML alone.

**Text model** (category, sentiment, severity; en/hi/mr/Hinglish):
- **v1 (ships now)**: character n-gram TF-IDF (`char_wb` 2–5, robust to typos, Devanagari and code-mixing), with logistic regression heads for category and sentiment and ridge regression for severity.
- **v2 (`--with-embeddings`)**: the same heads on the **multilingual sentence embeddings the service already computes for RAG**. The service prefers v2 automatically once it's exported.
- **Evaluated on held-out *phrases*** (GroupShuffleSplit): the test sentences describe problems the model never saw a variant of. A random split scores **1.00 F1**, but that is memorisation, and the report states it as a warning.

| Synthetic held-out phrases | Category macro-F1 | Serious-incident recall | Severity MAE |
|---|---|---|---|
| Keyword rules (baseline) | 0.525 | — | — |
| Char model alone | 0.418 | 0.244 | — |
| **Char model + safety guards (shipped)** | 0.466 | **0.695** | 0.172 |
| Embedding model (+ guards) | *run `ml/run_all.sh --with-embeddings`* | | |

*Honest reading:* with only a few phrasings per category, character n-grams don't generalise to unseen wording. That is why the guard layer, the LLM second opinion and the embedding variant exist. Real labelled complaints will improve this more than any model change.

**Fake-review detector.** Gradient-boosted trees over 12 behavioural features computed from MongoDB when a review arrives:
- account age, how much the reviewer posts and how varied their ratings are
- how far the rating is from the worker's usual rating, and how soon after booking the review came
- copy-paste similarity to other recent reviews
- review bursts, and the same household reviewing the same worker repeatedly

| Synthetic test set | ROC-AUC | PR-AUC | Precision / recall @ 0.7 | Flagged: sybil / collusion / sabotage / genuine |
|---|---|---|---|---|
| Logistic regression | 0.917 | — | — | — |
| **GBDT (shipped)** | **0.922** | 0.861 | 0.954 / 0.829 | 97.9% / 96.4% / 97.9% / **0.3%** |

Copy-paste similarity carries 74% of the model's weight, a known weakness: attackers who paraphrase will be harder to catch.

**Wiring**:
- Flagged reviews are **excluded from the reliability score**: they neither boost nor attack a worker.
- Admins see the top reasons, worked out from the trees (e.g. "very new reviewer account").
- Complaints get category, severity and priority (`urgent`/`high`/`medium`/`low`). The admin desk is now a **priority queue**: safety and theft first, with a severity meter and summary.
- Star-only reviews (no comment) are now sent for fake-review scoring too.

## 7. Learned recommendation feed ("Recommended for you")

- **Logging**: impressions and clicks come from the app (`POST /api/v1/events`, batched). Book, accept, complete, cancel and review events are logged **server-side**, so they can't be faked from the browser.
- **14 features**:
  - what the household needs: service affinity, city match, price fit
  - the worker's quality: rating, reliability, number of reviews, experience
  - popularity and smoothed click-through rate
  - **taste similarity**: the household's mean embedding vs the worker's
  - **item-item collaborative filtering**: "liked by households like you"
  - their history with this worker: booked before, negative history
  - cold start: whether the worker is new
- **Model**: GBDT estimating P(book). Then **2 of 10 slots go to the best new workers** (cold start and fairness of exposure), at most 4 per service type, and a reason chip on each card ("In your city", "Like workers you chose", "New on SahaAI").
- **Training data**: a **marketplace simulator** generates households with hidden preferences and a position-biased click and booking model. Features are computed **point-in-time** (no leakage), and the split is time-based (days 0–22 train, 23–30 test).

| Policy | Logged feeds AUC | NDCG@10 | Full catalogue: expected bookings in top 10 | New workers in top 10 |
|---|---|---|---|---|
| Today's sort (reliability, rating) | 0.648 | 0.660 | 1.81 | 20.0% |
| Popularity | 0.659 | 0.657 | 2.37 | 20.0% |
| Logistic regression | 0.774 | 0.738 | 4.24 | 13.5% |
| GBDT | **0.791** | **0.740** | **4.49** | 16.1% |
| **GBDT + exploration (shipped)** | — | — | 4.42 | **23.6%** |

The full-catalogue column uses the simulator's *true* booking probabilities to score the top 10 out of all 400 workers, so it avoids the bias of only re-ranking what was shown. Learned ranking is about **2.4× better** than today's sort. Exploration costs 1.6% of that and raises new workers' exposure from 16% to 24%.

- **Serving**: `GET /api/v1/ai/feed`. If the AI service is down, the API falls back to the plain ordering, so the home screen is never empty. Platform statistics are cached for 5 minutes; the household's own history is read fresh on each request.

## 8. Load balancing (MongoDB kept)

- `deploy/docker-compose.yml` runs: **nginx** → **2× API** → **2× AI service**, plus **Redis**. MongoDB stays on **Atlas M0** (`--profile local-db` starts a local Mongo for offline use).
- **nginx**:
  - `least_conn`, passive health checks (3 failures → skipped for 10 s), keep-alive connections to the replicas
  - SSE-safe chat route: no buffering, 130 s timeout, never retried on another replica
  - safe retries for other API calls
  - rate limits per IP: 20 r/s on the API, 10 r/min on login/register
  - gzip, immutable asset caching, an `X-Served-By` header showing which replica answered
- **Service-to-service calls are balanced too**: the API reaches the AI service through nginx's internal port 8081.
- **Shared state across replicas**: Redis holds chat sessions, rate limits and reliability events; the BM25 index rebuilds per replica.
- **Hot-reloadable ML models**: retrain, copy the JSON into `ai-service/models/`, and every replica picks it up within 30 s.
- `node deploy/loadtest.mjs` reports throughput, p50/p95/p99 latency, status codes and how requests spread across replicas. Scale out with `docker compose up -d --scale api=4`.

---

## Screenshots

`docs/screenshots/` contains nine phone-size screens rendered from the real components (mock API, placeholder icons): language picker, Hindi login, Marathi registration, the Marathi availability editor, the Hindi "Recommended for you" feed, the booking form with time slots and a clash warning, booking detail, the Marathi assistant, and the admin priority queue.

## How to run

```bash
# 0. install (once) — note: npm install, not npm ci (new packages were added)
npm install && (cd ai-service && npm install) && (cd sahaai-frontend && npm install)

# 1. tests
npm run test:unit                       # time-slot logic
(cd ai-service && npm test)             # RAG, BM25/RRF, trust & safety, recommender, guardrails, multilingual
(cd sahaai-frontend && npm run check:i18n)

# 2. evaluation + retraining (Python 3.10+, free, CPU)
(cd ai-service && npm run eval:rag)     # BM25 vs vector vs hybrid
bash ml/run_all.sh --with-embeddings    # Windows: powershell -File ml\run_all.ps1 -WithEmbeddings

# 3a. dev, as before: backend `npm run dev`, ai-service `npm run dev`, frontend `npm run dev`

# 3b. load-balanced stack
cp deploy/.env.example deploy/.env      # fill in MONGODB_URI, secrets, GROQ_API_KEY
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up --build -d
node deploy/loadtest.mjs                # see requests spread over the replicas

# 4. Android app (needs Android Studio, free)
cd sahaai-frontend
cp .env.android.example .env.production # set VITE_API_URL to your laptop's Wi-Fi IP, e.g. http://192.168.1.10:8080/api/v1
npm run android:init                    # first time only: creates android/
npm run android:icons                   # app icon from resources/icon.png
npm run android:open                    # Android Studio → Run ▶ or Build → APK
```

## What was verified here, and what wasn't

This sandbox had no access to npm, PyPI, Hugging Face, Groq or Atlas, so:

| Verified here | How |
|---|---|
| ML training + all metrics above | Python / scikit-learn, full runs |
| TS model runtime = scikit-learn (TF-IDF, LR, ridge, GBDT, 14 reco features) | replayed `checks`: 18 + 12 tests, 6–9 decimal places |
| BM25, RRF, language preference, BM25 fallback, trust policy, Indic guardrails, original guardrail suite | 13 + 12 + 22 + 45 unit tests, run with real zod |
| Time-slot / clash / availability logic | 26 assertions |
| AI service type-checks | `tsc --strict` with real zod/@types/node: 0 errors in project code |
| Frontend compiles, every import resolves; 9 screens render in Chromium in en/hi/mr with **no runtime errors** | esbuild + Playwright with a mocked API |
| Backend imports resolve, all three i18n dictionaries complete (356 keys) | esbuild, `check:i18n` |

| Not run here, so please run on your machine | |
|---|---|
| `npm test` / `npm run test:api` / `npm run test:chat-e2e` against live services | `npm install` then run them |
| Vector + hybrid RAG metrics, embedding-based trust model | `npm run eval:rag`, `ml/run_all.sh --with-embeddings` |
| `docker compose up` / `nginx -t` | Docker Desktop (free) |
| APK build | Android Studio |

## Known limitations / next steps

- Synthetic training data. Retrain on real data with `npm run ml:export-interactions` → `python ml/train_recommender.py --data ml/data/interactions.csv`, and on labelled complaints with `--texts`.
- The fake-review model relies heavily on copy-paste similarity; add device and IP signals and paraphrase detection.
- Backend error messages (e.g. validation errors) are still in English; the UI around them is translated.
- The BM25 index is in memory per replica, fine up to tens of thousands of documents. Beyond that, put Atlas Search (`$search`, free on M0) behind the same `LexicalSearch` interface.
- The Web Speech API depends on the device: Chrome on Android supports Hindi; Marathi voices vary, and the app falls back to a Hindi voice.
