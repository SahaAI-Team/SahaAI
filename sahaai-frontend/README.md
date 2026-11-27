# SahaAI — Frontend

A React (JavaScript) frontend for the SahaAI household-workforce backend — a
black, Uber/Urban-Company-inflected marketplace connecting households with
verified maids, cooks, babysitters, caregivers and drivers.

Built with: **React 18 · Vite · React Router · Framer Motion · Axios · lucide-react**.
Styling is hand-written CSS (no UI kit) using a small design-token system, so
the look isn't generic Tailwind/Bootstrap defaults.

## What's included

- **Landing page** — marketing hero, how-it-works, trust section.
- **Auth** — Uber-style split-screen login and signup, with a household/worker
  role toggle on signup. Access tokens are kept in memory + localStorage;
  refresh tokens live in the httpOnly cookie the backend already sets, and a
  silent-refresh interceptor retries a request once after a 401.
- **Household flow** — browse/filter verified workers (service, city,
  experience, rate), view a worker's profile and reviews, send a booking
  request (one-time or recurring), track bookings, cancel, leave a review on
  completed bookings, file complaints.
- **Worker flow** — create/edit worker profile (service, bio, skills, rate,
  city), accept/decline/complete incoming booking requests, view reviews and
  complaints against them.
- **Admin** — a minimal complaints desk (look up a worker by ID, see
  complaints against them, move status through open → reviewing → resolved).
  The backend doesn't expose a "list all complaints" endpoint yet, so this is
  intentionally a lookup tool rather than a full dashboard.
- Toasts, empty states, loading states, and small Framer Motion touches
  (staggered entrances, tab pill, modal spring-in, hover lift) rather than
  motion on every element.

## Getting it running

### 1. Start the backend first

From the backend project:

```bash
npm install
npm run dev
```

Make sure its `.env` has:

```
CORS_ORIGIN=http://localhost:5173
```

(Or add both `http://localhost:5173,http://127.0.0.1:5173` if you switch
between them — the backend reads `CORS_ORIGIN` as a comma-separated list.)

### 2. Configure and run this frontend

```bash
npm install
cp .env.example .env
```

Edit `.env` if your backend isn't on the default port:

```
VITE_API_URL=http://localhost:3000/api/v1
```

Then:

```bash
npm run dev
```

Open the printed local URL (default `http://localhost:5173`).

### 3. Build for production

```bash
npm run build
npm run preview   # optional local check of the production build
```

Output lands in `dist/`.

## Trying it out

1. Register two accounts — one as **"I need help"** (household), one as
   **"I offer services"** (worker).
2. Log in as the worker and fill out **Your worker profile** (pick a
   service, add a rate/city — without a profile the worker won't show up in
   search).
3. Log in as the household, go to **Find help**, and book that worker.
4. Log back in as the worker, accept the request from **Requests**, then
   mark it completed.
5. Back as the household, open the completed booking and **leave a review**
   — it updates the worker's average rating immediately.
6. Try **File a complaint** from a booking, then (if you also register an
   `admin`-role account by hand in the database, since there's no admin
   signup flow) use the **Complaints desk** to resolve it.

## Notes on the backend contract

- The frontend calls exactly the routes defined in
  `src/routes/*.js` on the backend (`/auth`, `/workers`, `/bookings`,
  `/reviews`, `/complaints`) — nothing was invented on the frontend side.
- `GET /bookings/:id` doesn't populate the other party's name (only the list
  endpoints do), so a single booking's detail page shows the counterpart
  name only when it was already available from the list; this is a backend
  data-shape limitation, not a frontend bug.
- There's no "list all workers awaiting verification" or "list all
  complaints" admin endpoint yet — if you add them, the admin section is the
  natural place to extend.
