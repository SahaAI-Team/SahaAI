/**
 * End-to-end API test: exercises every backend route (and the AI service's own routes)
 * against a RUNNING stack. Creates fresh, uniquely-named test users each run.
 *
 *   npm run dev                         (backend, :3000)
 *   cd ai-service && npm run dev        (AI service, :4100)
 *   npm run create-admin                (once — the admin checks need an admin login)
 *   npm run test:api
 *
 * Env: API_URL (default http://localhost:3000/api/v1), AI_SERVICE_URL, INTERNAL_SERVICE_TOKEN,
 *      ADMIN_EMAIL (default admin@sahaai.local) / ADMIN_PASSWORD (from .env; admin checks are skipped without it)
 *      RAZORPAY_KEY_SECRET / RAZORPAY_WEBHOOK_SECRET (read from .env): with Razorpay TEST keys the
 *      payment checks create real test orders and simulate the checkout/webhook by signing them
 *      exactly as Razorpay does. No money moves.
 */
import "dotenv/config";
import { createHmac } from "node:crypto";

const API = process.env.API_URL || `http://localhost:${process.env.PORT || 3000}/api/v1`;
const ROOT = API.replace(/\/api\/v1\/?$/, "");
const AI = process.env.AI_SERVICE_URL || "http://localhost:4100";
const INTERNAL = process.env.INTERNAL_SERVICE_TOKEN || "";
const ADMIN = {
  email: process.env.ADMIN_EMAIL || "admin@sahaai.local",
  password: process.env.ADMIN_PASSWORD || "",
};

const results = [];
const run = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ymd = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const daysAgo = (n) => ymd(new Date(Date.now() - n * 86400000));

async function call(method, url, { token, body, headers = {}, raw = false } = {}) {
  const res = await fetch(url.startsWith("http") ? url : API + url, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* SSE or HTML */
  }
  return { status: res.status, json, text: raw ? text : undefined, headers: res.headers };
}

function check(name, cond, detail = "") {
  results.push({ name, ok: Boolean(cond), detail });
  console.log(`${cond ? "  ✓" : "  ✗"} ${name}${!cond && detail ? `  -> ${detail}` : ""}`);
}
const expectStatus = (name, r, status, extra = true) =>
  check(`${name} [${status}]`, r.status === status && extra, `got ${r.status} ${JSON.stringify(r.json)?.slice(0, 200)}`);

const section = (t) => console.log(`\n${t}`);

/** Adds money to a household wallet so it can pay booking deposits (Razorpay TEST order, signed checkout). */
async function fundWallet(token, amount = 50000) {
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret) return false;
  const o = await call("POST", "/payments/topup/order", { token, body: { amount } });
  const orderId = o.json?.data?.checkout?.order_id;
  if (!orderId) return false;
  const paymentId = `pay_fund${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const signature = createHmac("sha256", secret).update(`${orderId}|${paymentId}`).digest("hex");
  const v = await call("POST", "/payments/verify", {
    token,
    body: { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature },
  });
  return v.status === 200;
}

async function main() {
  console.log(`API: ${API}\nAI service: ${AI}\nrun id: ${run}`);

  section("Health");
  expectStatus("GET /", await call("GET", ROOT + "/"), 200);
  expectStatus("GET /healthcheck", await call("GET", "/healthcheck"), 200);
  const nf = await call("GET", "/does-not-exist");
  expectStatus("unknown route returns JSON 404", nf, 404, nf.json?.success === false);

  section("Auth");
  const pw = `T${crypto.randomUUID()}!a1`; // throwaway accounts: random password every run
  const hhEmail = `hh.${run}@test.local`;
  const wkEmail = `wk.${run}@test.local`;
  const otherEmail = `hh2.${run}@test.local`;
  expectStatus("register household", await call("POST", "/auth/register", { body: { fullName: "Test Household", email: hhEmail, password: pw, phone: "9000000001" } }), 201);
  expectStatus("register worker", await call("POST", "/auth/register", { body: { fullName: "Test Worker", email: wkEmail, password: pw, role: "worker" } }), 201);
  expectStatus("register 2nd household", await call("POST", "/auth/register", { body: { fullName: "Other Household", email: otherEmail, password: pw } }), 201);
  expectStatus("register duplicate email", await call("POST", "/auth/register", { body: { fullName: "Dup", email: hhEmail.toUpperCase(), password: pw } }), 409);
  expectStatus("register as admin is refused", await call("POST", "/auth/register", { body: { fullName: "X", email: `adm.${run}@t.local`, password: pw, role: "admin" } }), 400);
  expectStatus("register missing fields", await call("POST", "/auth/register", { body: { email: "a@b.c" } }), 400);
  expectStatus("register invalid email", await call("POST", "/auth/register", { body: { fullName: "X", email: "not-an-email", password: pw } }), 400);
  expectStatus("register short password", await call("POST", "/auth/register", { body: { fullName: "X", email: `short.${run}@t.local`, password: "123" } }), 400);
  expectStatus("malformed JSON body", await call("POST", "/auth/login", { body: "{bad json" }), 400);

  const login = async (email, password = pw) => (await call("POST", "/auth/login", { body: { email, password } })).json?.data;
  const bad = await call("POST", "/auth/login", { body: { email: hhEmail, password: "wrong" } });
  expectStatus("login wrong password", bad, 401);
  const hhLogin = await login(hhEmail);
  check("login household returns tokens + user without password", hhLogin?.accessToken && hhLogin?.user && !("password" in hhLogin.user));
  const wkLogin = await login(wkEmail);
  const otherLogin = await login(otherEmail);
  const HH = hhLogin?.accessToken;
  const WK = wkLogin?.accessToken;
  const OT = otherLogin?.accessToken;
  check("fund test household wallets (booking deposits)", (await fundWallet(HH)) && (await fundWallet(OT)), "needs Razorpay TEST keys in .env");
  const wkId = wkLogin?.user?.id;

  const me = await call("GET", "/auth/me", { token: HH });
  expectStatus("GET /auth/me", me, 200, me.json?.data?.email === hhEmail && !("password" in (me.json?.data ?? {})));
  expectStatus("GET /auth/me without token", await call("GET", "/auth/me"), 401);
  expectStatus("GET /auth/me with garbage token", await call("GET", "/auth/me", { token: "abc.def.ghi" }), 401);
  const ref = await call("POST", "/auth/refresh-token", { body: { refreshToken: hhLogin?.refreshToken } });
  expectStatus("POST /auth/refresh-token", ref, 200, Boolean(ref.json?.data?.accessToken));
  expectStatus("refresh token cannot be reused", await call("POST", "/auth/refresh-token", { body: { refreshToken: hhLogin?.refreshToken } }), 401);
  expectStatus("refresh without token", await call("POST", "/auth/refresh-token", { body: {} }), 401);
  // a throwaway user for logout
  await call("POST", "/auth/register", { body: { fullName: "Bye", email: `bye.${run}@t.local`, password: pw } });
  const bye = await login(`bye.${run}@t.local`);
  expectStatus("POST /auth/logout", await call("POST", "/auth/logout", { token: bye?.accessToken }), 200);
  expectStatus("refresh after logout is refused", await call("POST", "/auth/refresh-token", { body: { refreshToken: bye?.refreshToken } }), 401);

  section("Worker profiles");
  const list = await call("GET", "/workers");
  expectStatus("GET /workers (public)", list, 200, Array.isArray(list.json?.data));
  const maids = await call("GET", "/workers?serviceType=maid&city=pune&minExperience=5&maxHourlyRate=250");
  expectStatus("GET /workers with filters", maids, 200, (maids.json?.data ?? []).every((w) => w.service_type === "maid" && /pune/i.test(w.city) && w.experience_years >= 5 && w.hourly_rate <= 250));
  expectStatus("GET /workers city with regex chars does not crash", await call("GET", "/workers?city=" + encodeURIComponent("(Pune")), 200);
  expectStatus("GET /workers invalid serviceType", await call("GET", "/workers?serviceType=plumber"), 400);
  expectStatus("GET /workers/:id invalid id", await call("GET", "/workers/123"), 404);
  expectStatus("GET /workers/me/profile before creating", await call("GET", "/workers/me/profile", { token: WK }), 404);
  expectStatus("household cannot create worker profile", await call("POST", "/workers/profile", { token: HH, body: { serviceType: "maid" } }), 403);
  expectStatus("create profile invalid serviceType", await call("POST", "/workers/profile", { token: WK, body: { serviceType: "plumber" } }), 400);
  const created = await call("POST", "/workers/profile", {
    token: WK,
    body: {
      serviceType: "cook",
      skills: ["north indian", "tiffin", "baking"],
      bio: `Home cook ${run}, specialises in North Indian thalis and healthy tiffin meals`,
      experienceYears: 6,
      hourlyRate: 300,
      city: "Pune",
      area: "Aundh",
      // every day, daytime slots: booking tests below run on arbitrary weekdays
      availability: Object.fromEntries(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].map((d) => [d, ["morning", "afternoon", "evening"]])),
    },
  });
  expectStatus("worker creates profile", created, 201);
  const profileId = created.json?.data?.id;
  expectStatus("duplicate profile", await call("POST", "/workers/profile", { token: WK, body: { serviceType: "cook" } }), 409);
  expectStatus("GET /workers/me/profile", await call("GET", "/workers/me/profile", { token: WK }), 200);
  const patched = await call("PATCH", "/workers/profile", { token: WK, body: { hourlyRate: 320, bio: `Home cook ${run}: North Indian thalis, healthy tiffin meals and birthday baking` } });
  expectStatus("PATCH /workers/profile", patched, 200, patched.json?.data?.hourly_rate === 320);
  expectStatus("PATCH profile invalid serviceType rejected", await call("PATCH", "/workers/profile", { token: WK, body: { serviceType: "plumber" } }), 400);
  expectStatus("PATCH profile negative rate rejected", await call("PATCH", "/workers/profile", { token: WK, body: { hourlyRate: -5 } }), 400);
  const pub = await call("GET", `/workers/${profileId}`);
  expectStatus("GET /workers/:id public profile", pub, 200, pub.json?.data?.full_name === "Test Worker" && !("password" in (pub.json?.data ?? {})));

  section("Language");
  expectStatus("set language to Marathi", await call("PATCH", "/auth/me/preferences", { token: WK, body: { language: "mr" } }), 200);
  const meLang = await call("GET", "/auth/me", { token: WK });
  expectStatus("language is stored on the user", meLang, 200, meLang.json?.data?.preferred_language === "mr");
  expectStatus("unknown language rejected", await call("PATCH", "/auth/me/preferences", { token: WK, body: { language: "fr" } }), 400);

  section("Bookings");
  const start = daysAgo(3);
  expectStatus("worker cannot create booking", await call("POST", "/bookings", { token: WK, body: { workerId: wkId, serviceType: "cook", startDate: start } }), 403);
  expectStatus("booking missing fields", await call("POST", "/bookings", { token: HH, body: { workerId: wkId } }), 400);
  expectStatus("booking invalid date", await call("POST", "/bookings", { token: HH, body: { workerId: wkId, serviceType: "cook", startDate: "not-a-date" } }), 400);
  expectStatus("booking end before start", await call("POST", "/bookings", { token: HH, body: { workerId: wkId, serviceType: "cook", startDate: start, endDate: daysAgo(10) } }), 400);
  expectStatus("booking invalid workerId", await call("POST", "/bookings", { token: HH, body: { workerId: "nope", serviceType: "cook", startDate: start, startTime: "09:00", endTime: "11:00" } }), 404);
  expectStatus("recurring without frequency", await call("POST", "/bookings", { token: HH, body: { workerId: wkId, serviceType: "cook", scheduleType: "recurring", startDate: start } }), 400);
  expectStatus("hourly without hours", await call("POST", "/bookings", { token: HH, body: { workerId: wkId, serviceType: "cook", scheduleType: "hourly", startDate: start } }), 400);
  const b1 = await call("POST", "/bookings", { token: HH, body: { workerId: wkId, serviceType: "cook", scheduleType: "hourly", hours: 2, startTime: "09:00", startDate: start, notes: "e2e" } });
  expectStatus("create hourly booking", b1, 201, b1.json?.data?.estimated_cost === 640);
  expectStatus("one-time booking needs a time slot", await call("POST", "/bookings", { token: HH, body: { workerId: wkId, serviceType: "cook", startDate: start } }), 400);
  expectStatus("booking outside the worker's availability", await call("POST", "/bookings", { token: HH, body: { workerId: wkId, serviceType: "cook", startDate: start, startTime: "21:30", endTime: "23:00" } }), 400);
  expectStatus("time slot end before start", await call("POST", "/bookings", { token: HH, body: { workerId: wkId, serviceType: "cook", startDate: start, startTime: "12:00", endTime: "10:00" } }), 400);
  expectStatus("hourly end time is derived", b1, 201, b1.json?.data?.end_time === "11:00" && b1.json?.data?.time_slot === "morning");
  const b2 = await call("POST", "/bookings", { token: HH, body: { workerId: wkId, serviceType: "cook", scheduleType: "recurring", frequency: "weekly", startDate: start, startTime: "14:00", endTime: "16:00" } });
  expectStatus("create recurring booking", b2, 201);
  const b3 = await call("POST", "/bookings", { token: HH, body: { workerId: wkId, serviceType: "cook", startDate: ymd(new Date(Date.now() + 5 * 86400000)), startTime: "09:00", endTime: "11:00" } });
  expectStatus("create one-time booking", b3, 201);
  const B1 = b1.json?.data?.id;
  const B2 = b2.json?.data?.id;
  const B3 = b3.json?.data?.id;

  const myH = await call("GET", "/bookings/my", { token: HH });
  expectStatus("GET /bookings/my (household)", myH, 200, myH.json?.data?.length === 3 && myH.json.data[0].worker_name === "Test Worker");
  const myW = await call("GET", "/bookings/my", { token: WK });
  expectStatus("GET /bookings/my (worker)", myW, 200, myW.json?.data?.length === 3 && myW.json.data[0].household_name === "Test Household");
  const one = await call("GET", `/bookings/${B1}`, { token: WK });
  expectStatus("GET /bookings/:id (party)", one, 200, one.json?.data?.worker_name === "Test Worker" && one.json.data.reviewed === false);
  expectStatus("GET /bookings/:id (outsider)", await call("GET", `/bookings/${B1}`, { token: OT }), 403);
  expectStatus("GET /bookings/:id (bad id)", await call("GET", "/bookings/xyz", { token: HH }), 404);

  expectStatus("worker cannot complete a pending booking", await call("PATCH", `/bookings/${B1}/status`, { token: WK, body: { status: "completed" } }), 400);
  expectStatus("household cannot accept", await call("PATCH", `/bookings/${B1}/status`, { token: HH, body: { status: "accepted" } }), 400);
  expectStatus("worker accepts B1", await call("PATCH", `/bookings/${B1}/status`, { token: WK, body: { status: "accepted" } }), 200);
  expectStatus("booking that clashes with an accepted slot", await call("POST", "/bookings", { token: HH, body: { workerId: wkId, serviceType: "cook", startDate: start, startTime: "10:00", endTime: "12:00" } }), 409);
  const busy = await call("GET", `/bookings/worker/${wkId}/busy?date=${start}`, { token: HH });
  expectStatus("GET busy slots for a day", busy, 200, busy.json?.data?.busy?.some((x) => x.start_time === "09:00" && x.end_time === "11:00" && x.confirmed) && !JSON.stringify(busy.json).includes("household"));
  expectStatus("busy slots bad date", await call("GET", `/bookings/worker/${wkId}/busy?date=tomorrow`, { token: HH }), 400);
  expectStatus("worker rejects B3", await call("PATCH", `/bookings/${B3}/status`, { token: WK, body: { status: "rejected" } }), 200);
  expectStatus("household cannot cancel a rejected booking", await call("PATCH", `/bookings/${B3}/status`, { token: HH, body: { status: "cancelled" } }), 400);
  expectStatus("household cancels pending B2", await call("PATCH", `/bookings/${B2}/status`, { token: HH, body: { status: "cancelled" } }), 200);
  expectStatus("worker cannot accept a cancelled booking", await call("PATCH", `/bookings/${B2}/status`, { token: WK, body: { status: "accepted" } }), 400);
  expectStatus("outsider cannot change status", await call("PATCH", `/bookings/${B1}/status`, { token: OT, body: { status: "cancelled" } }), 403);

  section("Attendance");
  const today = ymd(new Date());
  expectStatus("worker cannot mark attendance", await call("PUT", `/bookings/${B1}/attendance`, { token: WK, body: { date: today, status: "present" } }), 403);
  expectStatus("attendance on non-accepted booking", await call("PUT", `/bookings/${B2}/attendance`, { token: HH, body: { date: today, status: "present" } }), 400);
  expectStatus("attendance future date", await call("PUT", `/bookings/${B1}/attendance`, { token: HH, body: { date: ymd(new Date(Date.now() + 86400000)), status: "present" } }), 400);
  expectStatus("attendance before booking start", await call("PUT", `/bookings/${B1}/attendance`, { token: HH, body: { date: daysAgo(10), status: "present" } }), 400);
  expectStatus("attendance invalid status", await call("PUT", `/bookings/${B1}/attendance`, { token: HH, body: { date: today, status: "late" } }), 400);
  expectStatus("owner marks today present", await call("PUT", `/bookings/${B1}/attendance`, { token: HH, body: { date: today, status: "present" } }), 200);
  expectStatus("owner marks 2 days ago absent", await call("PUT", `/bookings/${B1}/attendance`, { token: HH, body: { date: daysAgo(2), status: "absent" } }), 200);
  expectStatus("worker request needs a note", await call("POST", `/bookings/${B1}/attendance/request`, { token: WK, body: { date: daysAgo(1) } }), 400);
  expectStatus("worker requests yesterday", await call("POST", `/bookings/${B1}/attendance/request`, { token: WK, body: { date: daysAgo(1), note: "Owner not present" } }), 201);
  expectStatus("duplicate request", await call("POST", `/bookings/${B1}/attendance/request`, { token: WK, body: { date: daysAgo(1), note: "again" } }), 409);
  expectStatus("request for a day already present", await call("POST", `/bookings/${B1}/attendance/request`, { token: WK, body: { date: today, note: "x" } }), 409);
  const pending = await call("GET", "/bookings/attendance/requests", { token: HH });
  expectStatus("GET /bookings/attendance/requests", pending, 200, pending.json?.data?.length === 1 && pending.json.data[0].worker_name === "Test Worker");
  expectStatus("worker cannot list owner requests", await call("GET", "/bookings/attendance/requests", { token: WK }), 403);
  expectStatus("respond invalid decision", await call("PATCH", `/bookings/${B1}/attendance/${daysAgo(1)}/request`, { token: HH, body: { decision: "maybe" } }), 400);
  expectStatus("owner approves request", await call("PATCH", `/bookings/${B1}/attendance/${daysAgo(1)}/request`, { token: HH, body: { decision: "approve", hours: 3 } }), 200);
  expectStatus("respond when no open request", await call("PATCH", `/bookings/${B1}/attendance/${daysAgo(1)}/request`, { token: HH, body: { decision: "approve" } }), 404);
  const att = await call("GET", `/bookings/${B1}/attendance`, { token: WK });
  const s = att.json?.data?.summary;
  expectStatus("GET attendance summary", att, 200, s?.present_days === 2 && s?.absent_days === 1 && s?.total_hours === 5 && s?.amount_due === 1600);
  expectStatus("GET attendance bad month", await call("GET", `/bookings/${B1}/attendance?month=2026-1`, { token: HH }), 400);
  expectStatus("GET attendance outsider", await call("GET", `/bookings/${B1}/attendance`, { token: OT }), 403);

  section("Reviews");
  expectStatus("review before completion", await call("POST", "/reviews", { token: HH, body: { bookingId: B1, rating: 5 } }), 400);
  expectStatus("worker completes B1", await call("PATCH", `/bookings/${B1}/status`, { token: WK, body: { status: "completed" } }), 200);
  expectStatus("household cannot cancel a completed booking", await call("PATCH", `/bookings/${B1}/status`, { token: HH, body: { status: "cancelled" } }), 400);
  expectStatus("review rating out of range", await call("POST", "/reviews", { token: HH, body: { bookingId: B1, rating: 7 } }), 400);
  expectStatus("review non-integer rating", await call("POST", "/reviews", { token: HH, body: { bookingId: B1, rating: "abc" } }), 400);
  expectStatus("outsider cannot review", await call("POST", "/reviews", { token: OT, body: { bookingId: B1, rating: 4 } }), 403);
  expectStatus("submit review", await call("POST", "/reviews", { token: HH, body: { bookingId: B1, rating: 4, comment: "Tasty food, but arrived 20 minutes late twice." } }), 201);
  expectStatus("duplicate review", await call("POST", "/reviews", { token: HH, body: { bookingId: B1, rating: 5 } }), 409);
  const revs = await call("GET", `/reviews/worker/${wkId}`);
  expectStatus("GET /reviews/worker/:id (public)", revs, 200, revs.json?.data?.length === 1);
  expectStatus("GET /reviews/worker/bad-id", await call("GET", "/reviews/worker/bad-id"), 400);
  const flagged = await call("GET", `/bookings/${B1}`, { token: HH });
  check("booking now flagged reviewed", flagged.json?.data?.reviewed === true);
  const rated = await call("GET", `/workers/${profileId}`);
  check("worker avg_rating updated to 4", rated.json?.data?.avg_rating === 4, JSON.stringify(rated.json?.data?.avg_rating));

  section("Complaints");
  expectStatus("complaint missing fields", await call("POST", "/complaints", { token: HH, body: { workerId: wkId } }), 400);
  expectStatus("complaint invalid workerId", await call("POST", "/complaints", { token: HH, body: { workerId: "nope", description: "x" } }), 400);
  expectStatus("complaint about a non-worker", await call("POST", "/complaints", { token: HH, body: { workerId: otherLogin?.user?.id, description: "x" } }), 404);
  expectStatus("complaint with someone else's booking", await call("POST", "/complaints", { token: OT, body: { workerId: wkId, bookingId: B1, description: "x" } }), 400);
  expectStatus("worker cannot file complaint", await call("POST", "/complaints", { token: WK, body: { workerId: wkId, description: "x" } }), 403);
  const comp = await call("POST", "/complaints", { token: HH, body: { workerId: wkId, bookingId: B1, description: "Worker left the gas stove on and the kitchen door unlocked." } });
  expectStatus("file complaint", comp, 201, comp.json?.data?.status === "open");
  const CID = comp.json?.data?.id;
  const mine = await call("GET", "/complaints/my", { token: HH });
  expectStatus("GET /complaints/my", mine, 200, mine.json?.data?.length === 1);
  expectStatus("worker sees complaints against self", await call("GET", `/complaints/worker/${wkId}`, { token: WK }), 200);
  expectStatus("worker cannot see other worker's complaints", await call("GET", `/complaints/worker/${otherLogin?.user?.id}`, { token: WK }), 403);
  expectStatus("household cannot list complaints against a worker", await call("GET", `/complaints/worker/${wkId}`, { token: HH }), 403);
  expectStatus("non-admin cannot change complaint status", await call("PATCH", `/complaints/${CID}/status`, { token: HH, body: { status: "resolved" } }), 403);

  const admin = await login(ADMIN.email, ADMIN.password);
  if (!admin) {
    check("admin login (run `npm run create-admin` first)", false, `no admin ${ADMIN.email}`);
  } else {
    const AD = admin.accessToken;
    const adList = await call("GET", `/complaints/worker/${wkId}`, { token: AD });
    expectStatus("admin lists complaints against worker", adList, 200, adList.json?.data?.length === 1);
    expectStatus("admin invalid status", await call("PATCH", `/complaints/${CID}/status`, { token: AD, body: { status: "closed" } }), 400);
    expectStatus("admin unknown complaint", await call("PATCH", `/complaints/${"0".repeat(24)}/status`, { token: AD, body: { status: "resolved" } }), 404);
    expectStatus("admin marks reviewing", await call("PATCH", `/complaints/${CID}/status`, { token: AD, body: { status: "reviewing" } }), 200);
    expectStatus("admin resolves", await call("PATCH", `/complaints/${CID}/status`, { token: AD, body: { status: "resolved" } }), 200);
  }

  await salaryAndPayments({ pw, OT });

  section("AI assistant (through the backend)");
  const st = await call("GET", "/ai/status");
  expectStatus("GET /ai/status", st, 200, st.json?.data?.online === true);
  check("AI status reports database + RAG readiness", st.json?.data?.database === "connected" && st.json?.data?.rag === "ready", JSON.stringify(st.json?.data));
  expectStatus("POST /ai/chat without login", await call("POST", "/ai/chat", { body: { message: "hi" } }), 401);
  expectStatus("POST /ai/chat empty message", await call("POST", "/ai/chat", { token: HH, body: { message: "   " } }), 400);
  const chat = await call("POST", "/ai/chat", { token: HH, body: { message: "How does hourly booking work?", sessionId: `e2e-${run}` }, raw: true });
  check(
    "POST /ai/chat streams an SSE reply",
    chat.status === 200 && chat.headers.get("content-type")?.includes("text/event-stream") && /event: token/.test(chat.text) && /event: done/.test(chat.text),
    `${chat.status} ${chat.text?.slice(0, 200)}`,
  );

  section("AI service (direct)");
  const h = await call("GET", `${AI}/health`).catch(() => ({ status: 0, json: null }));
  if (h.status === 0) {
    check(`AI service reachable at ${AI} (start it with: cd ai-service && npm run dev)`, false);
    return summary();
  }
  expectStatus("GET /health", h, 200, h.json?.status === "ok");
  const I = { "x-internal-token": INTERNAL };
  expectStatus("retrieve without internal token", await call("POST", `${AI}/internal/rag/retrieve`, { body: { query: "x" } }), 401);
  expectStatus("retrieve invalid body", await call("POST", `${AI}/internal/rag/retrieve`, { headers: I, body: { target: "nope" } }), 400);
  const kn = await call("POST", `${AI}/internal/rag/retrieve`, { headers: I, body: { target: "knowledge", query: "what if the owner was not home to mark attendance", k: 3 } });
  expectStatus("RAG knowledge retrieval", kn, 200, kn.json?.count > 0 && /attendance/i.test(kn.json.results[0].title));
  // the new profile was re-embedded via /internal/rag/reindex-worker after create/patch
  await sleep(1500);
  const wr = await call("POST", `${AI}/internal/rag/retrieve`, { headers: I, body: { target: "workers", query: "cook for north indian tiffin meals", k: 5, filters: { city: "Pune" } } });
  expectStatus("RAG worker retrieval finds the new (unverified) worker", wr, 200, (wr.json?.results ?? []).some((w) => w.userId === wkId));
  const avail = await call("POST", `${AI}/internal/rag/retrieve`, { headers: I, body: { target: "workers", query: "cook", filters: { serviceType: "cook", availability: { day: "wednesday", slot: "evening" } } } });
  expectStatus("RAG availability filter", avail, 200, (avail.json?.results ?? []).every((w) => w.availability?.wednesday?.includes("evening")));
  expectStatus("reindex-worker invalid id", await call("POST", `${AI}/internal/rag/reindex-worker`, { headers: I, body: { userId: "x" } }), 400);
  expectStatus("reindex-worker", await call("POST", `${AI}/internal/rag/reindex-worker`, { headers: I, body: { userId: wkId } }), 202);
  expectStatus("nlp analyze invalid", await call("POST", `${AI}/ai/nlp/analyze`, { headers: I, body: { text: "" } }), 400);
  expectStatus("nlp analyze", await call("POST", `${AI}/ai/nlp/analyze`, { headers: I, body: { source: "review", sourceId: `r-${run}`, workerId: wkId, text: "Very good", rating: 5 } }), 202);
  expectStatus("chat direct without JWT", await call("POST", `${AI}/ai/chat`, { body: { message: "hi" } }), 401);
  await sleep(1500);
  const rel = await call("GET", `/workers/${profileId}`);
  check("reliability score recomputed after review (>0)", rel.json?.data?.reliability_score > 0, JSON.stringify(rel.json?.data?.reliability_score));

  summary();
}

function summary() {
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) {
    console.log("Failed:");
    for (const f of failed) console.log(` - ${f.name}${f.detail ? `: ${f.detail}` : ""}`);
    process.exitCode = 1;
  }
}

const hmac = (secret, data) => createHmac("sha256", secret).update(data).digest("hex");
const daysInMonth = (month) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

/** Waits up to `ms` for a "salary" event on the live SSE stream, after `trigger()` runs. */
async function expectLiveEvent(token, bookingId, trigger, ms = 5000) {
  const ctrl = new AbortController();
  const res = await fetch(`${API}/live`, { headers: { Authorization: `Bearer ${token}` }, signal: ctrl.signal });
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  const got = (async () => {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return false;
      buf += dec.decode(value, { stream: true });
      if (buf.includes("event: ready") && !buf.includes("__triggered")) {
        buf += "__triggered";
        await trigger();
      }
      const m = /event: salary\ndata: (.+)\n/.exec(buf);
      if (m && JSON.parse(m[1]).bookingId === bookingId) return true;
    }
  })();
  const timeout = sleep(ms).then(() => false);
  const ok = await Promise.race([got, timeout]).catch(() => false);
  ctrl.abort();
  return ok;
}

// ---------------- Salary (attendance-based, real time) + Razorpay payments ----------------
async function salaryAndPayments({ pw, OT }) {
  section("Salary from attendance (live)");
  const em = `wk2.${run}@test.local`;
  const hhEm = `hh3.${run}@test.local`;
  await call("POST", "/auth/register", { body: { fullName: "Salary Worker", email: em, password: pw, role: "worker" } });
  await call("POST", "/auth/register", { body: { fullName: "Salary Household", email: hhEm, password: pw, phone: "9000000003" } });
  const W = (await call("POST", "/auth/login", { body: { email: em, password: pw } })).json?.data;
  const H = (await call("POST", "/auth/login", { body: { email: hhEm, password: pw } })).json?.data;
  await fundWallet(H.accessToken);
  await call("POST", "/workers/profile", { token: W.accessToken, body: { serviceType: "maid", experienceYears: 3, hourlyRate: 150, city: "Pune", skills: ["cleaning"] } });

  // All test days inside the current month: start up to 5 days ago (or today on the 1st)
  const today = ymd(new Date());
  const month = today.slice(0, 7);
  const back = Math.min(5, Number(today.slice(8, 10)) - 1);
  const start = daysAgo(back);
  const days = Array.from({ length: back + 1 }, (_, i) => daysAgo(back - i));
  const base = { workerId: W.user.id, serviceType: "maid", scheduleType: "recurring", frequency: "daily", startDate: start, startTime: "08:00", endTime: "10:00" };

  expectStatus("monthly salary refused for a one-time booking", await call("POST", "/bookings", { token: H.accessToken, body: { ...base, scheduleType: "one_time", frequency: undefined, payType: "monthly", payRate: 6000 } }), 400);
  expectStatus("invalid pay rate", await call("POST", "/bookings", { token: H.accessToken, body: { ...base, payType: "per_visit", payRate: -5 } }), 400);
  const dflt = await call("POST", "/bookings", { token: H.accessToken, body: { ...base, startTime: "17:00", endTime: "18:30" } });
  expectStatus("booking without pay terms gets the suggested per-visit pay (rate × hours)", dflt, 201, dflt.json?.data?.pay_type === "per_visit" && dflt.json?.data?.pay_rate === 225);
  await call("PATCH", `/bookings/${dflt.json?.data?.id}/status`, { token: H.accessToken, body: { status: "cancelled" } });

  const b = await call("POST", "/bookings", { token: H.accessToken, body: { ...base, payType: "monthly", payRate: 6000, paidLeaves: 1 } });
  expectStatus("daily booking with a monthly salary + 1 paid leave", b, 201, b.json?.data?.pay_type === "monthly" && b.json?.data?.paid_leaves === 1);
  const BID = b.json?.data?.id;
  expectStatus("worker can't change the salary", await call("PATCH", `/bookings/${BID}/pay-terms`, { token: W.accessToken, body: { payType: "monthly", payRate: 9000 } }), 403);
  expectStatus("pay terms: invalid paid leaves", await call("PATCH", `/bookings/${BID}/pay-terms`, { token: H.accessToken, body: { payType: "monthly", payRate: 6200, paidLeaves: 20 } }), 400);
  expectStatus("household revises the offer while pending", await call("PATCH", `/bookings/${BID}/pay-terms`, { token: H.accessToken, body: { payType: "monthly", payRate: 6200, paidLeaves: 1 } }), 200);
  expectStatus("worker accepts", await call("PATCH", `/bookings/${BID}/status`, { token: W.accessToken, body: { status: "accepted" } }), 200);
  expectStatus("salary is fixed once accepted", await call("PATCH", `/bookings/${BID}/pay-terms`, { token: H.accessToken, body: { payType: "monthly", payRate: 100 } }), 409);

  const s0 = await call("GET", `/bookings/${BID}/salary`, { token: W.accessToken });
  const perDay = 6200 / daysInMonth(month);
  const r2 = (n) => Math.round(n * 100) / 100;
  // The booking starts mid-month, so this month's salary covers start..month-end only (pro-rated)
  const daysCovered = daysInMonth(month) - Number(start.slice(8, 10)) + 1;
  expectStatus("GET salary before any attendance", s0, 200, s0.json?.data?.earned === 0 && s0.json?.data?.days?.unmarked === days.length && s0.json?.data?.projected === r2(perDay * daysCovered));
  expectStatus("salary: bad month", await call("GET", `/bookings/${BID}/salary?month=2026-13`, { token: H.accessToken }), 400);
  expectStatus("salary: outsider", await call("GET", `/bookings/${BID}/salary`, { token: OT }), 403);

  // The worker's open dashboard gets a push the moment the owner marks a day
  const pushed = await expectLiveEvent(W.accessToken, BID, () =>
    call("PUT", `/bookings/${BID}/attendance`, { token: H.accessToken, body: { date: days.at(-1), status: "present" } }),
  );
  check("live: worker receives a salary event when the owner marks attendance", pushed);
  const s1 = await call("GET", `/bookings/${BID}/salary`, { token: W.accessToken });
  check("salary moves immediately after one present day", s1.json?.data?.earned === r2(perDay), JSON.stringify(s1.json?.data?.earned));

  // Mark the rest: first two days absent (one paid leave, one deducted) when there's room
  const absentDays = days.length >= 3 ? days.slice(0, 2) : [];
  for (const d of days.slice(0, -1)) {
    await call("PUT", `/bookings/${BID}/attendance`, { token: H.accessToken, body: { date: d, status: absentDays.includes(d) ? "absent" : "present" } });
  }
  const s2 = (await call("GET", `/bookings/${BID}/salary`, { token: H.accessToken })).json?.data;
  const paidDays = days.length - (absentDays.length ? 1 : 0);
  check(
    `salary after ${days.length} day(s): ${paidDays} paid day(s) × ₹${r2(perDay)}`,
    s2?.earned === r2(perDay * paidDays) && s2?.days?.paid_leaves_used === (absentDays.length ? 1 : 0) && s2?.deductions === r2(perDay * (absentDays.length ? 1 : 0)),
    JSON.stringify({ earned: s2?.earned, days: s2?.days, deductions: s2?.deductions }),
  );
  check("projection = covered days' salary minus unpaid absences", s2?.projected === r2(perDay * (daysCovered - (absentDays.length ? 1 : 0))), JSON.stringify(s2?.projected));
  check("day-by-day breakdown with running total", s2?.daily?.filter((d) => d.scheduled).length >= days.length && s2.daily.at(-1).cumulative >= s2.earned);

  const sumW = await call("GET", `/salary/summary?month=${month}`, { token: W.accessToken });
  expectStatus("worker earnings summary", sumW, 200, sumW.json?.data?.totals?.earned === s2?.earned && sumW.json?.data?.bookings?.[0]?.counterpart_name === "Salary Household");
  const sumH = await call("GET", "/salary/summary", { token: H.accessToken });
  expectStatus("household dues summary", sumH, 200, sumH.json?.data?.totals?.balance_due === s2?.earned);
  expectStatus("summary needs login", await call("GET", "/salary/summary"), 401);

  section("Payments (Razorpay + cash)");
  const cfg = await call("GET", "/payments/config", { token: H.accessToken });
  expectStatus("GET /payments/config", cfg, 200, typeof cfg.json?.data?.razorpay?.enabled === "boolean");
  const rzp = cfg.json?.data?.razorpay ?? {};
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  const hookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  const salaryNow = async () => (await call("GET", `/bookings/${BID}/salary`, { token: H.accessToken })).json?.data;

  if (!rzp.enabled) {
    expectStatus("online payment refused when Razorpay isn't configured", await call("POST", "/payments/order", { token: H.accessToken, body: { bookingId: BID } }), 503);
  } else {
    expectStatus("worker can't create a payment order", await call("POST", "/payments/order", { token: W.accessToken, body: { bookingId: BID } }), 403);
    expectStatus("order above the amount due is refused", await call("POST", "/payments/order", { token: H.accessToken, body: { bookingId: BID, amount: s2.earned + 1 } }), 400);
    expectStatus("order for a month outside the booking", await call("POST", "/payments/order", { token: H.accessToken, body: { bookingId: BID, month: "2020-01" } }), 400);

    // 1) part payment confirmed by Razorpay's webhook
    const o1 = await call("POST", "/payments/order", { token: H.accessToken, body: { bookingId: BID, amount: 100 } });
    expectStatus("create Razorpay order for ₹100", o1, 201, o1.json?.data?.checkout?.amount === 10000 && /^order_/.test(o1.json?.data?.checkout?.order_id ?? "") && o1.json?.data?.checkout?.key === rzp.key_id);
    const order1 = o1.json?.data?.checkout?.order_id;
    if (hookSecret && order1) {
      const event = (name, pay) => JSON.stringify({ entity: "event", event: name, payload: { payment: { entity: pay } } });
      const pay1 = { id: `pay_test${run}a`, entity: "payment", amount: 10000, currency: "INR", status: "captured", order_id: order1, method: "upi" };
      const bodyOk = event("payment.captured", pay1);
      expectStatus("webhook with a bad signature is rejected", await call("POST", "/payments/webhook", { body: bodyOk, headers: { "x-razorpay-signature": "deadbeef" } }), 400);
      expectStatus("webhook payment.captured", await call("POST", "/payments/webhook", { body: bodyOk, headers: { "x-razorpay-signature": hmac(hookSecret, bodyOk) } }), 200);
      expectStatus("webhook is idempotent (Razorpay retries)", await call("POST", "/payments/webhook", { body: bodyOk, headers: { "x-razorpay-signature": hmac(hookSecret, bodyOk) } }), 200);
      const afterHook = await salaryNow();
      check("₹100 counted as paid, balance reduced", afterHook?.paid === 100 && afterHook?.balance_due === r2(s2.earned - 100), JSON.stringify({ paid: afterHook?.paid, due: afterHook?.balance_due }));

      // a failed attempt
      const of = await call("POST", "/payments/order", { token: H.accessToken, body: { bookingId: BID, amount: 50 } });
      const failBody = event("payment.failed", { id: `pay_test${run}f`, entity: "payment", amount: 5000, status: "failed", order_id: of.json?.data?.checkout?.order_id, error_description: "Payment declined" });
      await call("POST", "/payments/webhook", { body: failBody, headers: { "x-razorpay-signature": hmac(hookSecret, failBody) } });
      const listed = await call("GET", `/payments/booking/${BID}`, { token: H.accessToken });
      check("failed payment recorded with its reason", listed.json?.data?.some((p) => p.status === "failed" && p.failure_reason === "Payment declined"));
    } else {
      check("RAZORPAY_WEBHOOK_SECRET set (needed for webhook checks)", false, "set it in .env to test webhooks");
    }

    // 2) pay the rest through checkout: verify the signature checkout.js returns
    const o2 = await call("POST", "/payments/order", { token: H.accessToken, body: { bookingId: BID } });
    const due = (await salaryNow())?.balance_due;
    expectStatus("order defaults to the full balance due", o2, 201, o2.json?.data?.checkout?.amount === Math.round(due * 100));
    const order2 = o2.json?.data?.checkout?.order_id;
    const paymentId = `pay_test${run}b`;
    expectStatus("verify with a wrong signature fails", await call("POST", "/payments/verify", { token: H.accessToken, body: { razorpay_order_id: order2, razorpay_payment_id: paymentId, razorpay_signature: "0".repeat(64) } }), 400);
    const o3 = await call("POST", "/payments/order", { token: H.accessToken, body: { bookingId: BID } });
    const order3 = o3.json?.data?.checkout?.order_id;
    const sig = keySecret ? hmac(keySecret, `${order3}|${paymentId}`) : "";
    expectStatus("other household can't verify this payment", await call("POST", "/payments/verify", { token: OT, body: { razorpay_order_id: order3, razorpay_payment_id: paymentId, razorpay_signature: sig } }), 404);
    const v = await call("POST", "/payments/verify", { token: H.accessToken, body: { razorpay_order_id: order3, razorpay_payment_id: paymentId, razorpay_signature: sig } });
    expectStatus("verify checkout signature -> paid", v, 200, v.json?.data?.status === "paid" && v.json?.data?.method === "razorpay");
    expectStatus("verify again is idempotent", await call("POST", "/payments/verify", { token: H.accessToken, body: { razorpay_order_id: order3, razorpay_payment_id: paymentId, razorpay_signature: sig } }), 200);
    const settled = await salaryNow();
    check("balance is zero after paying in full", settled?.balance_due === 0 && settled?.paid === s2.earned, JSON.stringify({ paid: settled?.paid, due: settled?.balance_due }));
    expectStatus("nothing left to pay online", await call("POST", "/payments/order", { token: H.accessToken, body: { bookingId: BID } }), 400);

    if (hookSecret) {
      const refundBody = JSON.stringify({ entity: "event", event: "refund.processed", payload: { refund: { entity: { id: `rfnd_${run}`, payment_id: paymentId, amount: Math.round(due * 100) } } } });
      const wBal = async () => (await call("GET", "/wallet", { token: W.accessToken })).json?.data?.balance;
      const beforeRefund = await wBal();
      expectStatus("refund webhook", await call("POST", "/payments/webhook", { body: refundBody, headers: { "x-razorpay-signature": hmac(hookSecret, refundBody) } }), 200);
      expectStatus("refund webhook retried (idempotent)", await call("POST", "/payments/webhook", { body: refundBody, headers: { "x-razorpay-signature": hmac(hookSecret, refundBody) } }), 200);
      const afterRefund2 = await wBal();
      check("refund takes back the worker's 95% once (no double payment)", Math.abs(beforeRefund - afterRefund2 - r2(due * 0.95)) < 0.02, JSON.stringify({ beforeRefund, afterRefund2, due }));
      const afterRefund = await salaryNow();
      check("refunded payment no longer counts", afterRefund?.balance_due === due, JSON.stringify(afterRefund?.balance_due));
    }
  }

  // Cash paid outside the app
  expectStatus("worker can't record cash", await call("POST", "/payments/cash", { token: W.accessToken, body: { bookingId: BID, amount: 10 } }), 403);
  expectStatus("cash amount absurdly high", await call("POST", "/payments/cash", { token: H.accessToken, body: { bookingId: BID, amount: 999999 } }), 400);
  const before = await salaryNow();
  const cash = await call("POST", "/payments/cash", { token: H.accessToken, body: { bookingId: BID, amount: 50, note: "Paid in cash on Sunday" } });
  expectStatus("record a cash payment", cash, 201, cash.json?.data?.method === "cash" && cash.json?.data?.status === "paid");
  const afterCash = await salaryNow();
  check("cash payment counted", afterCash?.paid === r2(before.paid + 50), JSON.stringify({ before: before?.paid, after: afterCash?.paid }));
  const wl = await call("GET", `/payments/booking/${BID}`, { token: W.accessToken });
  expectStatus("worker sees payments (no abandoned checkouts)", wl, 200, wl.json?.data?.length > 0 && wl.json.data.every((p) => p.status !== "created") && wl.json.data.every((p) => !("razorpay_signature" in p)));
  expectStatus("GET /payments/my (worker)", await call("GET", "/payments/my", { token: W.accessToken }), 200);
  expectStatus("payments of a booking: outsider", await call("GET", `/payments/booking/${BID}`, { token: OT }), 403);

  section("Wallet, deposits, commission & payouts");
  const hw = await call("GET", "/wallet", { token: H.accessToken });
  expectStatus("GET /wallet (household)", hw, 200, typeof hw.json?.data?.balance === "number" && hw.json.data.deposit_percent >= 0);
  expectStatus("wallet needs login", await call("GET", "/wallet"), 401);
  expectStatus("deposit quote", await call("POST", "/wallet/deposit-quote", { token: H.accessToken, body: { startDate: daysAgo(-3), startTime: "09:00", endTime: "10:00", payType: "per_visit", payRate: 500 } }), 200);
  expectStatus("worker can't ask for a deposit quote", await call("POST", "/wallet/deposit-quote", { token: W.accessToken, body: { startDate: daysAgo(-3) } }), 403);
  expectStatus("top-up below ₹1 refused", await call("POST", "/payments/topup/order", { token: H.accessToken, body: { amount: 0 } }), 400);
  expectStatus("worker can't top up", await call("POST", "/payments/topup/order", { token: W.accessToken, body: { amount: 100 } }), 403);
  // a brand-new household can't book without a deposit
  const poorEm = `poor.${run}@t.local`;
  await call("POST", "/auth/register", { body: { fullName: "Empty Wallet", email: poorEm, password: pw } });
  const poor = (await call("POST", "/auth/login", { body: { email: poorEm, password: pw } })).json?.data?.accessToken;
  const noDep = await call("POST", "/bookings", { token: poor, body: { ...base, scheduleType: "one_time", frequency: undefined, startDate: daysAgo(-4), startTime: "17:00", endTime: "18:00", payType: "per_visit", payRate: 300 } });
  expectStatus("booking without a deposit is refused", noDep, 402, noDep.json?.errors?.[0]?.code === "DEPOSIT_REQUIRED" && noDep.json.errors[0].required === 60);
  const ww = await call("GET", "/wallet", { token: W.accessToken });
  expectStatus("GET /wallet (worker)", ww, 200, typeof ww.json?.data?.commission_percent === "number");
  const owed = (await call("GET", `/bookings/${BID}/salary`, { token: H.accessToken })).json?.data?.balance_due ?? 0;
  if (owed >= 1) {
    const wp = await call("POST", "/payments/wallet", { token: H.accessToken, body: { bookingId: BID } });
    expectStatus("pay the balance from the wallet (5% commission split)", wp, 201, wp.json?.data?.method === "wallet" && Math.abs(wp.json.data.commission + wp.json.data.worker_net - owed) < 0.01 && Math.abs(wp.json.data.commission - r2(owed * 0.05)) < 0.02);
  }
  expectStatus("pay from wallet when nothing is due", await call("POST", "/payments/wallet", { token: H.accessToken, body: { bookingId: BID } }), 400);
  expectStatus("worker can't pay from wallet", await call("POST", "/payments/wallet", { token: W.accessToken, body: { bookingId: BID } }), 403);
  expectStatus("invalid UPI ID refused", await call("PUT", "/wallet/payout-method", { token: W.accessToken, body: { type: "upi", vpa: "nope" } }), 400);
  expectStatus("invalid IFSC refused", await call("PUT", "/wallet/payout-method", { token: W.accessToken, body: { type: "bank", holder_name: "Test Worker", account_number: "123456789012", ifsc: "BAD" } }), 400);
  expectStatus("turn auto payout off", await call("PATCH", "/wallet/settings", { token: W.accessToken, body: { auto_payout: false } }), 200);
  const pm = await call("PUT", "/wallet/payout-method", { token: W.accessToken, body: { type: "bank", holder_name: "Test Worker", account_number: "123456789012", ifsc: "SBIN0001234" } });
  expectStatus("save bank payout account (full number never returned)", pm, 200, pm.json?.data?.payout_method?.account_last4 === "9012" && !JSON.stringify(pm.json).includes("123456789012"));
  expectStatus("household can't set a payout account", await call("PUT", "/wallet/payout-method", { token: H.accessToken, body: { type: "upi", vpa: "a@okaxis" } }), 403);
  expectStatus("withdraw more than the balance refused", await call("POST", "/wallet/withdraw", { token: W.accessToken, body: { amount: 99999999 } }), 402);
  expectStatus("platform summary is admin-only", await call("GET", "/wallet/platform", { token: W.accessToken }), 403);
}

main().catch((err) => {
  console.error("API test crashed:", err.message);
  console.error("Is the backend running on", API, "and the AI service on", AI, "?");
  process.exitCode = 1;
});
