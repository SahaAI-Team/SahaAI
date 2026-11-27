# Razorpay payments + live salary from attendance: change report

**Date:** 26 Nov 2026. **Scope:** backend API, React app (web, PWA, Android), AI assistant.
**Constraint kept:** free services only (Razorpay test mode is free) and MongoDB as the database.

## What was added

| Feature | What it does |
|---|---|
| **Agreed salary per booking** | The household offers a salary when booking: per hour, per visit, or monthly with paid leaves. The form suggests an amount from the worker's hourly rate × visit length. The worker sees it before accepting, and once accepted it can't be changed. |
| **Live salary engine** | Salary is recomputed from attendance and payments on every request. It returns earned so far, the month's projection, the value of one day, paid leaves used, deductions, paid, balance due and a day-by-day running total. |
| **Real-time updates** | Marking attendance or a payment pushes a `salary` event to both parties over Server-Sent Events. Measured: the worker's Earnings page updated **357 ms** after the owner marked a day, with no reload. A 30-second poll is the fallback. |
| **Updated every day** | A daily job just after midnight in `APP_TIMEZONE` (default Asia/Kolkata) refreshes every active booking's salary and stores a snapshot (`salarystatements`). "Today" no longer depends on the server's timezone. |
| **Razorpay checkout** | The server computes the amount due and creates the order. `checkout.js` collects the payment (UPI/card/netbanking/wallet). The server verifies the HMAC signature with a constant-time compare and marks the payment paid exactly once. |
| **Razorpay webhooks** | `payment.captured`, `order.paid`, `payment.failed` and `refund.processed`, verified against the raw body. Idempotent, so Razorpay's retries are safe. |
| **Cash payments** | The household records cash paid outside the app, and the balance updates for both sides. |
| **Earnings / Payments page** | Worker: earned this month across bookings, received, still to be paid, days worked, all live. Household: what's owed per worker. |
| **AI assistant** | New `get_salary` tool ("how much do I owe / have I earned?") and `record_cash_payment`. The old `make_payment` tool pointed at a non-existent endpoint and was removed. The FAQ has new or updated docs on salary and payments in en/hi/mr. |
| **3 languages** | 98 new strings in English, Hindi and Marathi. `npm run check:i18n` passes (454 keys). |

### Salary rules

| Pay type | Earned |
|---|---|
| per visit | visit amount × days marked present |
| hourly | Σ (hours on each present day × rate) |
| monthly | one day = monthly salary ÷ scheduled days in that month; present days + paid leaves (first *N* absences/month) are paid; further absences are deducted |

- Days not marked aren't paid until they're marked present. The projection assumes they will be.
- A booking that starts mid-month, or is completed or cancelled, only counts its own days.

Worked example, checked in the browser test: a daily maid on ₹6,500/month with 2 paid leaves, from 18 Nov, has 6 present days and 3 absences.
- One day is worth ₹6,500 ÷ 30 = **₹216.67**.
- Earned = (6 present + 2 paid leaves) × ₹216.67 = **₹1,733.33**.
- One absence is deducted (−₹216.67).
- The projection for the month is 12 paid days of 18–30 Nov = **₹2,600**.

## Files

**Backend, new:**
- `src/utils/salary.js`, `src/utils/dates.js`, `src/utils/razorpay.js`, `src/utils/live.js`
- `src/services/salary-service.js`
- `src/controllers/salary-controller.js`, `src/controllers/payment-controller.js`
- `src/routes/payment-router.js`, `src/routes/salary-router.js`
- `src/models/payment-model.js`, `src/models/salary-statement-model.js`
- `src/jobs/daily-salary.js`
- `tests/salary.test.js`

**Backend, changed:**
- `src/app.js`: routes, and the raw-body webhook mounted before `express.json`
- `src/index.js`: daily job, payment-mode log line
- `src/models/booking-model.js`: `pay_type`, `pay_rate`, `paid_leaves`, `closed_at`
- `src/controllers/booking-controller.js`: pay terms when booking, with a suggested default
- `src/controllers/attendance-controller.js`: shared timezone-aware "today"; salary refresh and live push after every change
- `src/routes/booking-router.js`
- `scripts/api-test.js`: new salary and payment section; the AI-service section no longer crashes the run when the AI service is down
- `package.json`: `test:unit` fixed for Node 22

**Frontend, new:**
- `src/components/SalaryPanel.jsx`, `src/components/PayTermsFields.jsx`
- `src/pages/Earnings.jsx`
- `src/lib/razorpay.js`, `src/lib/live.js`

**Frontend, changed:**
- `BookingDetail.jsx`: attendance and salary side by side; salary offer shown to the worker
- `WorkerProfileView.jsx`: salary offer in the booking form
- `AttendancePanel.jsx`: instant salary refresh after marking
- `Navbar.jsx`, `App.jsx`: Payments / Earnings nav and route
- `i18n/en.js`, `i18n/hi.js`, `i18n/mr.js`, `styles/features.css`, `scripts/check-i18n.mjs`

**AI service:**
- `src/chat/tools.ts`, `src/chat/guardrails/permissions.ts`, `src/chat/systemPrompt.ts`, `src/rag/knowledgeDocs.ts`, `eval/rag-queries.json`
- `tests/integration/salary-tools.test.ts` (new), plus updated `chat.test.ts` and `guardrails.test.ts`

**Deploy:**
- `deploy/docker-compose.yml`: Razorpay, timezone and change-stream env vars
- `deploy/nginx/nginx.conf`: unbuffered `/api/v1/live` SSE location; webhook location without retries
- `.env.example`, `deploy/.env.example`, `README.md`
- 4 new screenshots in `docs/screenshots/`

## Tests

| Suite | Result |
|---|---|
| Backend unit tests (`npm run test:unit`): salary rules, Razorpay signatures, time slots | **13 / 13** |
| API test (`npm run test:api`), new salary + payment section | **46 / 46** |
| API test, everything else | all pass, except the AI-service checks (that service wasn't running in the test sandbox) |
| AI service tests (incl. 4 new salary-tool tests) | **207 / 207** |
| RAG evaluation, BM25 mode, with 4 new salary/payment questions | R@1 **76.9%** (was 75.0%), R@3 96.2%; all 4 new questions found in the top 3 |
| i18n check | 454 keys in sync across en/hi/mr |
| Browser test (two users side by side) | owner marks a day → worker's earnings update live in 357 ms; Razorpay checkout → balance ₹0 for both; Hindi and Marathi views; mobile layout |

The API test found and fixed one bug in this work during development: the new `/api/v1` router briefly required login for every later `/api/v1/*` route.

**How it was tested.** This sandbox can't reach Razorpay, so a stand-in for Razorpay's Orders and Payments API was used, together with the exact signature formulas Razorpay documents. Checkout in the browser was replaced by a stub that returns a correctly signed response. On your machine, with real **test keys**:
- `npm run test:api` creates **real test orders** on Razorpay.
- It simulates the checkout and webhook by signing them with your secrets. No money moves.

Try one payment by hand too: in the app, pay with UPI ID `success@razorpay`.

## Limits

- **Paying the worker's bank account.** Money collected through Razorpay goes to the account that owns the keys (the platform). Automatic payouts to workers need **Razorpay Route** (linked accounts + KYC), which isn't included.
- **Several API replicas.** Instant cross-replica updates use MongoDB change streams (`LIVE_CHANGE_STREAMS=true`, needs Atlas or another replica set). That path couldn't be tested here. If it's unavailable, updates still arrive within 30 s by polling.
- **Changing an accepted salary.** Not possible, by design: create a new booking with the new salary.
