# SahaAI — AI-Powered Household Workforce Platform

**Find, book, pay and trust domestic help — in English, हिंदी and मराठी. Swipe to discover, talk to book, and let AI keep everyone honest.**

![Status](https://img.shields.io/badge/Status-Active-success)
![Platform](https://img.shields.io/badge/Platform-Android%20%7C%20PWA%20%7C%20Web-F2C331?style=for-the-badge)
![Frontend](https://img.shields.io/badge/Frontend-React%2018-61DAFB?style=for-the-badge&logo=react&logoColor=black)
![Backend](https://img.shields.io/badge/Backend-Node.js%20%2B%20Express-3C873A?style=for-the-badge&logo=node.js&logoColor=white)
![AI Service](https://img.shields.io/badge/AI%20Service-TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![LLM](https://img.shields.io/badge/LLM-Groq%20(gpt--oss--120b)-orange)
![RAG](https://img.shields.io/badge/AI-Hybrid%20RAG%20(BM25%20%2B%20MiniLM%20%2B%20RRF)-purple)
![ML](https://img.shields.io/badge/ML-GBDT%20Ranker%20%2B%20Fake--Review%20Detector-red)
![Agent](https://img.shields.io/badge/AI-Tool--Calling%20Agent-yellow)
![MongoDB](https://img.shields.io/badge/Database-MongoDB-47A248?style=for-the-badge&logo=mongodb&logoColor=white)
![Android](https://img.shields.io/badge/App-Capacitor%20Android-3DDC84?style=for-the-badge&logo=android&logoColor=white)
![Languages](https://img.shields.io/badge/Languages-EN%20%7C%20HI%20%7C%20MR-blueviolet)
![Payments](https://img.shields.io/badge/Payments-Razorpay%20(test%20mode)-0C2451)

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/app/02-find-help-swipe.png" width="190"><br><sub><b>Swipe to discover</b></sub></td>
    <td align="center"><img src="docs/screenshots/app/13-chat-booking-preview.png" width="190"><br><sub><b>Talk to book</b></sub></td>
    <td align="center"><img src="docs/screenshots/app/06-booking-negotiate.png" width="190"><br><sub><b>Negotiate the price</b></sub></td>
    <td align="center"><img src="docs/screenshots/app/14-hindi-home.png" width="190"><br><sub><b>In your language</b></sub></td>
  </tr>
</table>

---

## What is SahaAI?

SahaAI connects **households** with **domestic workers** — maids, cooks, babysitters, caregivers and drivers — and takes care of everything that usually goes wrong *after* the first phone call: agreeing a fair price, tracking attendance, paying salary, and knowing whether a review can be trusted.

- 🏠 **Households** discover workers through a learned, swipe-based feed, book with a deposit, mark attendance, pay from a wallet, and review.
- 👷 **Workers** set their own price, accept or decline requests (including counter-offers), see earnings update live, and withdraw to UPI.
- 🛡️ **Admins** get an AI-triaged complaints desk instead of a pile of unread text.
- 🤖 **An AI assistant** inside the app answers questions *and* actually does things — books, files complaints, checks the wallet — in three languages, by text or by voice.

> **Hiring help shouldn't depend on who you know, how well you read English, or whether you trust a stranger's five-star review.**

---

## The Problem We're Solving

Millions of Indian households depend on domestic help, and most of it still runs on word of mouth, cash and memory:

| What happens today | What goes wrong |
|---|---|
| A neighbour recommends "someone good" | No way to compare, verify, or find a worker outside your circle |
| Price is agreed over the phone | Disputes later — *"we agreed ₹6,000"* / *"no, ₹7,000"* |
| Attendance is remembered, or scribbled in a notebook | Arguments over leave days and how much salary is due |
| Salary is paid in cash | No record, no proof, no way to pay a worker who isn't home |
| Reviews on open platforms | Easy to fake, easy to buy, easy to use for revenge |
| Apps are in English | The worker — the person most affected — often can't read them |

**SahaAI's answer, in one flow:**

```
Swipe → Book (price from the worker, negotiable) → Attendance marked daily →
Salary calculated live → Paid from wallet → Honest review → Trust score → Better recommendations
```

**Example — a generic job board:**
> *Search "maid Pune" → get a list sorted by whoever paid to be on top.*

**SahaAI:**
> *"You usually book morning cooks around ₹200/hr in Pune. Here are three workers like the ones you've liked — and one new, well-reviewed cook who deserves a chance."*

And when you say, in Marathi, *"सुनीता देवी उद्या सकाळी बुक कर"*, the assistant finds her, reads back the price and deposit, and books only after you say **होय**.

---

## The Core Idea: A Closed Trust Loop

```mermaid
flowchart LR
    A[Swipe feed<br/>learned ranker] --> B[Book<br/>worker's price + negotiation]
    B --> C[Attendance<br/>marked by the owner]
    C --> D[Salary<br/>calculated live]
    D --> E[Pay<br/>wallet / UPI / cash]
    E --> F[Review & complaints<br/>AI-analysed]
    F --> G[Reliability score<br/>fake reviews removed]
    G --> A
```

Every step produces data that makes the next step fairer: swipes and bookings train the recommender, reviews and complaints feed the reliability score, and the reliability score decides who rises in the feed. That loop — not "it uses an LLM" — is what makes SahaAI more than a chatbot on a directory.

---

## Features

### 🔎 Discover and Book — a Swipe Feed That Learns
- One worker card at a time. **Swipe right** = interested (saved as a *like*), **swipe left** = not interested (never shown again)
- A **GBDT ranker** predicts *P(this household books this worker)* from **14 features**: rating, reliability, price fit, city match, service affinity, **taste similarity** (embeddings), **collaborative filtering** ("households that liked X also liked Y"), and more
- **Exploration slots** always reserve spots for brand-new workers, so newcomers aren't buried
- Every card says **why** it's shown — *"In your city"*, *"Like workers you chose"*
- Each swipe is logged and used for the next batch, which skips workers you've already seen
- Falls back to a transparent weighted formula, then to top-rated workers, if the model or service is unavailable

<table>
  <tr>
    <td align="center" valign="top"><img src="docs/screenshots/app/01-login.png" width="155"><br><sub>Login</sub></td>
    <td align="center" valign="top"><img src="docs/screenshots/app/02-find-help-swipe.png" width="155"><br><sub>Swipe feed</sub></td>
    <td align="center" valign="top"><img src="docs/screenshots/app/03-swipe-right-save.png" width="155"><br><sub>Swipe right = save</sub></td>
    <td align="center" valign="top"><img src="docs/screenshots/app/04-worker-profile.png" width="155"><br><sub>Worker profile</sub></td>
    <td align="center" valign="top"><img src="docs/screenshots/app/05-booking-price.png" width="155"><br><sub>Book at the worker's price</sub></td>
  </tr>
</table>

### 🤝 Fair Pricing and Negotiation
- The **worker sets the price** on their profile; the booking form shows it, read-only
- The household can **negotiate**: − / + controls show *"₹40 less than their price"* and the deposit updates live
- A counter-offer is a **request the worker must accept**: accepted → booked at the agreed amount; declined → rejected and the **deposit returns to the wallet**
- Once accepted, the salary is fixed, so a worker can never be paid less than agreed

<table>
  <tr>
    <td align="center" valign="top"><img src="docs/screenshots/app/06-booking-negotiate.png" width="190"><br><sub>Make an offer</sub></td>
    <td align="center" valign="top"><img src="docs/screenshots/app/16-household-offer-waiting.png" width="190"><br><sub>Waiting for the worker</sub></td>
    <td align="center" valign="top"><img src="docs/screenshots/app/17-worker-requests.png" width="190"><br><sub>Worker sees the offer</sub></td>
    <td align="center" valign="top"><img src="docs/screenshots/app/18-worker-offer.png" width="190"><br><sub>Accept or decline</sub></td>
  </tr>
</table>

### 💬 An AI Assistant That Actually Does Things — in Three Languages
- A **tool-calling agent** (Groq `gpt-oss-120b` via LangChain) with **19 tools**: find workers, preview/create bookings, attendance, salary, wallet, reviews, complaints, withdrawals…
- **Two-step confirmation** for anything involving money or a booking: the assistant *previews* ("₹160 deposit, Rekha, tomorrow 7–11 am. Shall I confirm?") and only acts on a **"yes" in your next message**
- The confirm tools take **no arguments** — they execute exactly what was previewed, so the model can't change the amount between preview and yes
- **How-it-works questions** are answered from SahaAI's own documents via hybrid **RAG**, not from the model's imagination
- A built-in **lie detector** replaces any reply that claims *"I've booked it"* when no tool actually succeeded; the page behind the chat **refreshes itself** after the assistant changes something
- The whole interface in **English, हिंदी and मराठी** (**547 strings** each, enforced by a build-time check); the assistant replies in the language and script you used, including **Hinglish**
- **Speak to it, hear the answer**: Android's own speech recognition and text-to-speech (free, no API key); the Web Speech API in a browser
- **Name matching across scripts**: *"सुनीता देवी"* is transliterated and fuzzy-matched to *Sunita Devi*

<table>
  <tr>
    <td align="center" valign="top"><img src="docs/screenshots/app/12-chat-rag.png" width="190"><br><sub>Answers from our own docs (RAG)</sub></td>
    <td align="center" valign="top"><img src="docs/screenshots/app/13-chat-booking-preview.png" width="190"><br><sub>Preview first, confirm after</sub></td>
    <td align="center" valign="top"><img src="docs/screenshots/app/14-hindi-home.png" width="190"><br><sub>App in Hindi</sub></td>
    <td align="center" valign="top"><img src="docs/screenshots/app/15-chat-hindi.png" width="190"><br><sub>Chat in Hindi</sub></td>
  </tr>
</table>

### 📅 Attendance, Live Salary, Wallet and Payments
- Only the **owner marks attendance**; if the owner wasn't home, the worker can **request** a day with a note, and the owner approves or rejects it
- Salary is **calculated live from attendance**: per visit, per hour, or monthly with **paid leaves** and day-by-day deductions — pushed to both sides instantly (Server-Sent Events), rolling over at Indian midnight (`Asia/Kolkata`)
- A **wallet** for every user. Households add money (**Razorpay** test mode); a **20% deposit** is locked when a booking is requested and returned if the worker declines or the booking ends
- Pay salary from the wallet, by UPI/card, or **record cash**; payments are verified by signature and webhook
- Workers see **live earnings**, set a **UPI/bank payout account**, and withdraw — with optional auto-payout
- Failed or abandoned checkout attempts only show in the session they happened in, so the screen never fills with stale errors

<table>
  <tr>
    <td align="center" valign="top"><img src="docs/screenshots/app/07-bookings.png" width="190"><br><sub>My bookings</sub></td>
    <td align="center" valign="top"><img src="docs/screenshots/app/08-booking-detail.png" width="190"><br><sub>Booking detail</sub></td>
    <td align="center" valign="top"><img src="docs/screenshots/app/09-salary-attendance.png" width="190"><br><sub>Live salary & attendance</sub></td>
    <td align="center" valign="top"><img src="docs/screenshots/app/10-wallet-payments.png" width="190"><br><sub>Wallet & payments</sub></td>
  </tr>
</table>

### 🛡️ Trust & Safety, and Built for Workers Too
- **Complaints** can be filed by tapping, or just by telling the assistant — it appears in the Complaints tab immediately
- Every review and complaint is read by an **NLP pipeline** — category, sentiment and **severity** — using a trained text classifier, with the LLM giving a second opinion (and a short summary) when the model is unsure or the case is serious
- A **fake-review detector** (GBDT, 12 behavioural features: account age, review bursts, copied text, time-to-review, one household dominating a worker's reviews…) flags suspicious reviews with human-readable reasons
- A **reliability score (0–100)** blends rating (60%) with conduct (40%), weights the *worst* incident so one serious problem isn't averaged away, and ignores flagged fake reviews
- Admins get a **triaged desk**: urgent safety and theft cases first, with the AI's reasoning
- Workers have their own app: requests (with counter-offers marked), live earnings, payout account, and a profile with service, rate and availability

<table>
  <tr>
    <td align="center" valign="top"><img src="docs/screenshots/app/11-complaints.png" width="190"><br><sub>Household complaints</sub></td>
    <td align="center" valign="top"><img src="docs/screenshots/app/21-admin-complaints.png" width="190"><br><sub>Admin desk, AI-triaged</sub></td>
    <td align="center" valign="top"><img src="docs/screenshots/app/19-worker-earnings.png" width="190"><br><sub>Worker earnings</sub></td>
    <td align="center" valign="top"><img src="docs/screenshots/app/20-worker-profile.png" width="190"><br><sub>Worker profile</sub></td>
  </tr>
</table>

### 🔐 Security and Guardrails
- **JWT** access tokens + rotating refresh tokens in httpOnly cookies; role-based access (household / worker / admin)
- **Role-checked tools**: the role comes from the verified token, never from the model — a worker's chat cannot call household-only tools
- **Prompt-injection defence**: retrieved text and tool output are wrapped in nonce-tagged data boundaries and never treated as instructions; a canary string detects prompt leaks
- Input sanitising, **PII masking** in chat memory, output moderation, and per-user **rate limiting**
- Secrets live only in `.env` files (git-ignored); demo passwords are read from the environment, never hard-coded

---

## Architecture

```
┌────────────────────┐   REST + cookies   ┌──────────────────────┐   SSE proxy (user's JWT)   ┌───────────────────────────┐
│  React frontend    │ ─────────────────▶ │  Backend API         │ ─────────────────────────▶ │  AI service (TypeScript)  │
│  Vite · web · PWA  │                    │  Express 5 · :3000   │ ◀───────────────────────── │  Express 5 · :4100        │
│  Capacitor Android │                    │  auth, workers,      │   tool calls (user's JWT)  │  RAG · agent · NLP        │
└────────────────────┘                    │  bookings, wallet,   │                            │  recommender · trust ML   │
                                          │  salary, payments    │ ── fire-and-forget ──────▶ │  Groq LLM (LangChain)     │
                                          └─────────┬────────────┘   NLP analyze / reindex    └────────────┬──────────────┘
                                                    │            MongoDB (shared database)                 │
                                                    └──────────────────────┬───────────────────────────────┘
                                                                           ▼
                                                     MongoDB (Atlas or local) · optional Redis
```

### How the Assistant Handles "Book Sunita Devi tomorrow morning"

```mermaid
sequenceDiagram
    participant U as You
    participant A as AI service (agent)
    participant G as Backend API
    U->>A: "Book Sunita Devi tomorrow morning" (+ your JWT)
    A->>A: auth · rate limit · sanitise · load last 10 turns
    A->>G: find_workers(name) — as you
    G-->>A: Sunita Devi
    A->>G: preview_booking(...) — saves a pending booking
    G-->>A: ₹140 deposit, nothing booked yet
    A->>A: lie-detector: no claim without a successful tool
    A-->>U: "₹140 deposit… Shall I confirm?"
    U->>A: "yes" / "हो" (a LATER message)
    A->>G: create_booking() — books exactly the preview
    G-->>A: booked
    A-->>U: "Booked!" → your Bookings page refreshes
```

### The Recommendation Pipeline

```
 your history + all workers
        │
        ▼
 1. candidates      remove left-swiped / complained-about workers          (rules)
 2. 14 features     service affinity · city · price fit · rating · reliability ·
                    taste similarity · collaborative filtering · …         (maths)
 3. GBDT score      P(you book this worker)                                (ML model)
 4. exploration     guarantee 2 slots for new workers                      (rule)
 5. diversity       cap per service type                                   (rule)
 6. reasons         top contributing features → "In your city"             (ML)
        │
        ▼
   swipe cards  ──▶  your swipes  ──▶  next batch
```

---

## Technology Stack

| Layer | Technology |
|---|---|
| **Frontend** | React 18, Vite 6, React Router 6, Axios, Framer Motion, lucide-react, hand-written CSS (dark, marigold theme) |
| **Mobile** | Capacitor 6 → native Android (APK) with speech-recognition, text-to-speech and status-bar plugins; installable **PWA** with service worker |
| **i18n** | Own lightweight React-Context layer (no library), English / Hindi / Marathi dictionaries, `Intl` formatting, Noto Sans Devanagari, build-time completeness check |
| **Backend** | Node.js 20+, Express 5, Mongoose 9, JWT (access + refresh), bcryptjs, Razorpay, Server-Sent Events |
| **AI service** | TypeScript, Express 5, LangChain + **Groq** (`openai/gpt-oss-120b`), zod, Vitest |
| **Embeddings** | Transformers.js MiniLM (384-d, runs **locally**, no API). Code default is multilingual `paraphrase-multilingual-MiniLM-L12-v2`; `.env.example` ships the lighter `all-MiniLM-L6-v2` — set `EMBEDDING_MODEL` to choose |
| **Retrieval** | BM25 + vector search fused with **Reciprocal Rank Fusion**, re-ranked by similarity, reliability and recency; MongoDB Atlas Vector Search *or* a built-in in-process index |
| **ML** | Python training scripts (`ml/`) → small JSON models served in TypeScript: GBDT recommender, text classifier, fake-review GBDT |
| **Database** | MongoDB (one database shared by backend and AI service), optional Redis for chat memory and rate limits |
| **Deploy** | Docker, docker-compose, nginx load balancer (`deploy/`) |

---

## Core AI Concepts Used

| Concept | Where in SahaAI |
|---|---|
| **LLM tool calling (agents)** | The assistant picks from 19 tools; our code validates, permission-checks and runs them as the user |
| **RAG** (Retrieval-Augmented Generation) | Help answers come from retrieved SahaAI documents, so the assistant doesn't invent policy |
| **Hybrid search + RRF** | BM25 (exact words) and embeddings (meaning) merged by rank, not raw score |
| **Embeddings** | Knowledge search, worker semantic search, and the "taste vector" of workers you liked |
| **Gradient-boosted decision trees (GBDT)** | Recommendation ranking (14 features) and fake-review detection (12 features) |
| **Collaborative filtering** | "Households that liked this worker also liked…" from co-occurrence |
| **Explore vs. exploit** | Reserved slots so new workers get fair exposure and the model gets fresh data |
| **Implicit feedback learning** | Impressions, clicks, likes/dislikes, bookings and reviews become training data |
| **Text classification + LLM second opinion** | Category, sentiment and severity of reviews and complaints |
| **Anomaly / fraud detection** | Behavioural features, not wording, flag suspicious reviews |
| **Guardrails** | Prompt-injection boundaries, role-checked tools, two-step confirmation, a *claim-vs-ledger* lie detector, PII masking, moderation |
| **Multilingual NLP** | Hinglish handling, Devanagari→Latin transliteration, fuzzy name matching, language-aware replies and voice |

---

## Project Structure

```
sahaai_codebase/
├── src/                     Backend API (Express 5, Mongoose)
│   ├── controllers/         bookings, salary, payments, wallet, attendance, feedback…
│   ├── models/              Booking, Wallet, Payment, Interaction (swipes/clicks), …
│   ├── routes/              REST routes + SSE live updates + AI proxy
│   └── utils/               salary maths, scheduling, pay terms & negotiation
├── ai-service/              TypeScript AI service
│   ├── src/chat/            agent loop, 19 tools, guardrails, confirmations, memory
│   ├── src/rag/             BM25, vector store, RRF fusion, re-ranker, knowledge docs
│   ├── src/recsys/          14 features, GBDT scoring, exploration, diversity
│   ├── src/trust/           fake-review features + models
│   ├── src/nlp/             complaint / review analysis
│   ├── models/              exported ML models (JSON)
│   └── tests/               229 tests (unit + integration)
├── ml/                      Python training: recommender, text classifier, fake-review model
├── sahaai-frontend/         React app (web, PWA, Android via Capacitor)
│   ├── src/pages/           screens
│   ├── src/components/      swipe deck, chat widget, negotiation, salary panel…
│   ├── src/i18n/            en / hi / mr dictionaries
│   └── android/             native Android project
├── deploy/                  docker-compose, nginx, load test
├── docs/                    developer guide + screenshots
├── run-android.ps1          one-click: servers + emulator + app
└── START-SAHAAI.bat         double-click launcher for Windows
```

---

## Quick Start

**Prerequisites:** Node.js 20+, a MongoDB (Atlas free tier or local), and a free [Groq API key](https://console.groq.com). For the Android app: Android Studio's SDK + emulator and JDK 21.

```bash
# 1. Backend API
npm install
cp .env.example .env              # set MONGODB_URI, secrets, DEMO_PASSWORD, SEED_MAID_PASSWORD, ADMIN_PASSWORD
npm run seed                      # sample maids
npm run seed:demo                 # demo households, workers, bookings, attendance, wallet
npm run create-admin              # admin account
npm run dev                       # http://localhost:3000

# 2. AI service  (new terminal)
cd ai-service
npm install
cp .env.example .env              # same MONGODB_URI + ACCESS_TOKEN_SECRET + INTERNAL_SERVICE_TOKEN, plus GROQ_API_KEY
npm run dev                       # http://localhost:4100

# 3. Frontend  (new terminal)
cd sahaai-frontend
npm install
cp .env.example .env              # VITE_API_URL=http://localhost:3000/api/v1
npm run dev                       # http://localhost:5173
```

On first start the AI service **seeds the knowledge base and embeds every worker automatically** — watch for `RAG index ready` in its log.

### Run the Android app (Windows)

```powershell
.\START-SAHAAI.bat           # or: .\run-android.ps1
```

This starts the backend and AI service, builds the APK for your Wi-Fi address, launches the emulator (with the laptop microphone connected), installs the app and opens it. Options: `-Rebuild`, `-NoEmulator`, `-Web`, `-Emulator` (uses `10.0.2.2`, no Wi-Fi needed).

### Demo accounts

| Role | Email | Password |
|---|---|---|
| Household | `aarav.mehta@home.sahaai.test` | your `DEMO_PASSWORD` |
| Worker | `sushila.kamble@worker.sahaai.test` | your `DEMO_PASSWORD` |
| Worker (Maid) | `sunita.devi@sahaai.test` | your `SEED_MAID_PASSWORD` |
| Admin | `admin@sahaai.local` | your `ADMIN_PASSWORD` |

Passwords are never stored in the repository. Changed one in `.env`? Run `node scripts/sync-demo-passwords.js` to copy it into the database.

📘 **Full details** — environment variables, API reference, salary and payments rules, load balancing, troubleshooting — are in the **[Developer Guide](docs/DEVELOPER_GUIDE.md)**. Architecture notes and results: [UPGRADE_REPORT.md](UPGRADE_REPORT.md), [PAYMENTS_SALARY_REPORT.md](PAYMENTS_SALARY_REPORT.md).

---

## Testing

| Suite | Command | Result |
|---|---|---|
| AI service (guardrails, agent, RAG, recommender, trust, voice booking, multilingual) | `cd ai-service && npm test` | **229 passing** |
| Backend (salary, schedule, wallet and deposit maths) | `npm run test:unit` | **20 passing** |
| Backend API end-to-end | `npm run test:api` | runs against a live server |
| Assistant end-to-end with the real LLM | `cd ai-service && npm run test:chat-e2e` | runs real booking flows through the live agent |
| i18n completeness | `cd sahaai-frontend && npm run check:i18n` | fails the build if any language is missing a string |

> **Honest note on the ML models.** There is no real marketplace data yet, so the recommender and fake-review models ship trained on a **realistic simulator** (`ml/synthetic_*.py`, evaluated with time-based splits and held-out phrases — fake-review model: ROC-AUC 0.92, precision 95% / recall 83% at its threshold, *on synthetic data*). Every swipe, click, booking and review is logged, and `npm run ml:export-interactions` exports real data so both models can be retrained on real users.

---

## Roadmap

- [ ] Retrain the recommender and fake-review models on real logged interactions
- [ ] Production deployment with HTTPS and a signed release build for the Play Store
- [ ] Razorpay live mode and real UPI payouts (RazorpayX)
- [ ] Push notifications for offers, attendance requests and salary due dates
- [ ] More languages (Tamil, Telugu, Bengali, Kannada) — the i18n layer and prompts are language-agnostic
- [ ] Worker verification with ID checks
- [ ] In-chat photo sharing for complaints

---

## Author

Built by [@pavithrasunilkumar](https://github.com/pavithrasunilkumar)

Also by the author: [IntriVue](https://github.com/pavithrasunilkumar/IntriVue) — AI-powered adaptive interview platform.

---

## Support

If SahaAI is useful or interesting, please ⭐ the repository. Issues and suggestions are welcome.

---

## License

This is an educational project. A license has not been chosen yet — until one is added, all rights are reserved by the authors.
