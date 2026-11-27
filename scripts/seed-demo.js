/**
 * Demo data: 12 workers (every service type) + 12 households, with wallets, bookings in every
 * state, attendance, wallet payments (commission + automatic payouts), reviews and complaints.
 *
 *   npm run dev            (the backend must be running — flows go through the real API,
 *                           so deposits, commission and payouts follow the real rules)
 *   npm run seed:demo
 *
 * Everyone logs in with the password in DEMO_PASSWORD (.env). Re-running is safe: existing accounts are reused
 * (and their password reset to DEMO_PASSWORD) and
 * the booking scenarios only run once (they're skipped if the household already has bookings).
 * Env: API_URL (default http://localhost:3000/api/v1)
 */
import "dotenv/config";
import bcrypt from "bcryptjs";
import { connectDB, mongoose } from "../src/db/db-connect.js";
import { User } from "../src/models/user-model.js";
import { WorkerProfile } from "../src/models/worker-profile-model.js";
import { Booking } from "../src/models/booking-model.js";
import { applyEntry } from "../src/services/wallet-service.js";
import { todayIn } from "../src/utils/dates.js";

const API = process.env.API_URL || `http://localhost:${process.env.PORT || 3000}/api/v1`;
const requireEnv = (name) => {
  const v = process.env[name];
  if (!v) {
    console.error(`Set ${name} in .env first (see .env.example). Demo passwords are never stored in the code.`);
    process.exit(1);
  }
  return v;
};
const PASSWORD = requireEnv("DEMO_PASSWORD");
const WALLET_CREDIT = 5000; // ₹ demo money in every household wallet

const ALL_WEEK = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const avail = (slots, days = ALL_WEEK) => Object.fromEntries(days.map((d) => [d, slots]));

// name, service, city, area, years, ₹/hr, rating, reliability, skills, bio, availability
const WORKERS = [
  ["Sushila Kamble", "cook", "Pune", "Kothrud", 9, 220, 4.8, 92, ["north indian", "maharashtrian", "tiffin"], "Home-style Maharashtrian and North Indian cooking; makes office tiffins.", avail(["morning", "evening"])],
  ["Kamala Iyer", "babysitter", "Pune", "Aundh", 7, 200, 4.9, 94, ["infant care", "homework help", "first aid"], "Trained in infant first aid; patient with toddlers and school kids.", avail(["morning", "afternoon", "evening"])],
  ["Ramesh Jadhav", "driver", "Pune", "Viman Nagar", 12, 250, 4.7, 90, ["city driving", "highway", "automatic & manual"], "12 years accident-free; knows Pune and Mumbai routes well.", avail(["morning", "afternoon", "evening"])],
  ["Lata Deshmukh", "caregiver", "Pune", "Baner", 10, 260, 4.8, 93, ["elderly care", "medication reminders", "mobility support"], "Cared for elderly patients after surgery; calm and caring.", avail(["morning", "afternoon"])],
  ["Anjali Shinde", "maid", "Pune", "Hadapsar", 4, 160, 4.2, 74, ["cleaning", "utensils", "laundry"], "Quick and tidy; prefers mornings.", avail(["morning", "afternoon"])],
  ["Vimal Gupta", "cook", "Mumbai", "Andheri", 6, 240, 4.5, 85, ["gujarati", "jain food", "snacks"], "Specialises in Gujarati and Jain meals.", avail(["morning", "evening"])],
  ["Farida Shaikh", "babysitter", "Mumbai", "Bandra", 5, 210, 4.6, 86, ["toddlers", "storytelling", "meal prep for kids"], "Cheerful nanny, speaks Hindi, Marathi and English.", avail(["afternoon", "evening"])],
  ["Prakash Pawar", "driver", "Mumbai", "Powai", 8, 230, 4.4, 82, ["city driving", "airport runs"], "Punctual, familiar with airport and office runs.", avail(["morning", "evening"])],
  ["Mary D'Souza", "caregiver", "Mumbai", "Dadar", 15, 280, 4.9, 97, ["dementia care", "physiotherapy support", "night care"], "15 years in home nursing; gentle with dementia patients.", avail(["morning", "afternoon", "evening"])],
  ["Pooja Bhosale", "maid", "Pune", "Wakad", 3, 150, 4.1, 70, ["mopping", "dusting", "utensils"], "Newer to SahaAI but hardworking and honest.", avail(["morning", "evening"])],
  ["Harish Kulkarni", "cook", "Pune", "Hinjewadi", 11, 260, 4.7, 91, ["south indian", "continental", "baking"], "Trained hotel cook; South Indian and continental.", avail(["morning", "afternoon", "evening"])],
  ["Rukmini Naik", "maid", "Pune", "Kharadi", 8, 190, 4.6, 87, ["deep cleaning", "kitchen", "ironing"], "Thorough deep cleaning; 8 years with families.", avail(["morning", "afternoon", "evening"])],
];

// name, phone, language
const HOUSEHOLDS = [
  ["Aarav Mehta", "9811000001", "en"],
  ["Neha Kulkarni", "9811000002", "mr"],
  ["Rohit Sharma", "9811000003", "hi"],
  ["Priya Nair", "9811000004", "en"],
  ["Sameer Joshi", "9811000005", "mr"],
  ["Ananya Rao", "9811000006", "en"],
  ["Vikram Singh", "9811000007", "hi"],
  ["Kavya Deshpande", "9811000008", "mr"],
  ["Arjun Patil", "9811000009", "en"],
  ["Ishita Banerjee", "9811000010", "en"],
  ["Manoj Tiwari", "9811000011", "hi"],
  ["Sneha Gokhale", "9811000012", "mr"],
];

const slug = (n) => n.toLowerCase().replace(/[^a-z]+/g, ".").replace(/^\.|\.$/g, "");
const emailOf = (name, kind) => `${slug(name)}@${kind}.sahaai.test`;

// ---------- tiny API client ----------
async function call(method, path, token, body) {
  const res = await fetch(API + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${json.message ?? ""}`);
  return json.data;
}
const login = async (email) => (await call("POST", "/auth/login", null, { email, password: PASSWORD })).accessToken;

// ---------- dates ----------
const today = todayIn();
const shift = (n) => {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const daysBetween = (from, to) => {
  const out = [];
  for (const d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
};

// ---------- accounts ----------
async function ensureUser(name, email, role, phone, language, passwordHash) {
  let user = await User.findOne({ email });
  if (!user) {
    user = await User.create({ full_name: name, email, phone, password: passwordHash, role, is_verified: true, preferred_language: language ?? "en" });
    return { user, created: true };
  }
  user.password = passwordHash; // keeps demo logins in step with DEMO_PASSWORD
  await user.save();
  return { user, created: false };
}

await connectDB();
const passwordHash = await bcrypt.hash(PASSWORD, 10);
const health = await fetch(API + "/healthcheck").catch(() => null);
if (!health?.ok) {
  console.error(`The backend isn't reachable at ${API}. Start it (npm run dev) and run this again.`);
  process.exit(1);
}

const W = {}; // name -> { id, token }
let newWorkers = 0;
for (const [name, service, city, area, years, rate, rating, score, skills, bio, availability] of WORKERS) {
  const email = emailOf(name, "worker");
  const { user, created } = await ensureUser(name, email, "worker", `98200${String(Object.keys(W).length + 1).padStart(5, "0")}`, "en", passwordHash);
  const token = await login(email);
  if (created || !(await WorkerProfile.findOne({ user_id: user._id }))) {
    await call("POST", "/workers/profile", token, { serviceType: service, skills, bio, experienceYears: years, hourlyRate: rate, city, area, availability });
    newWorkers++;
  }
  await WorkerProfile.updateOne({ user_id: user._id }, { avg_rating: rating, reliability_score: score, is_verified: true, availability });
  W[name] = { id: String(user._id), token, email };
}

const H = {};
let newHouseholds = 0;
for (const [name, phone, lang] of HOUSEHOLDS) {
  const email = emailOf(name, "home");
  const { user, created } = await ensureUser(name, email, "household", phone, lang, passwordHash);
  if (created) newHouseholds++;
  // demo money (idempotent: one credit per household, ever)
  await applyEntry({ userId: user._id, type: "topup", amount: WALLET_CREDIT * 100, ref: `seed:demo-credit:${user._id}`, note: "Demo credit" });
  H[name] = { id: String(user._id), token: await login(email), email };
}

// ---------- booking scenarios ----------
const book = (h, w, body) => call("POST", "/bookings", H[h].token, { workerId: W[w].id, ...body });
const status = (who, id, s) => call("PATCH", `/bookings/${id}/status`, who.token, { status: s });
const mark = async (h, id, dates, absent = []) => {
  for (const date of dates) await call("PUT", `/bookings/${id}/attendance`, H[h].token, { date, status: absent.includes(date) ? "absent" : "present" });
};
const payWallet = (h, id, amount) => call("POST", "/payments/wallet", H[h].token, { bookingId: id, ...(amount ? { amount } : {}) });
const review = (h, id, rating, comment) => call("POST", "/reviews", H[h].token, { bookingId: id, rating, comment });
const complain = (h, w, id, description) => call("POST", "/complaints", H[h].token, { bookingId: id, workerId: W[w].id, description });
const upi = (w, vpa) => call("PUT", "/wallet/payout-method", W[w].token, { type: "upi", vpa });

const monthStart = `${today.slice(0, 8)}01`;
const startFrom = (n) => (shift(-n) < monthStart ? monthStart : shift(-n)); // keep demo history inside this month
const pastDays = (n) => daysBetween(startFrom(n), shift(-1));

const SCENARIOS = [
  ["Aarav Mehta", "monthly cook, attendance + part-paid from wallet", async () => {
    const b = await book("Aarav Mehta", "Sushila Kamble", { serviceType: "cook", scheduleType: "recurring", frequency: "daily", startDate: startFrom(12), startTime: "08:00", endTime: "10:00", payType: "monthly", payRate: 6000, paidLeaves: 2, notes: "Lunch + dinner prep, no onion on Tuesdays" });
    await status(W["Sushila Kamble"], b.id, "accepted");
    const days = pastDays(12);
    await mark("Aarav Mehta", b.id, days, days.filter((_, i) => i === 3 || i === 7));
    await upi("Sushila Kamble", "sushila.kamble@okaxis");
    await payWallet("Aarav Mehta", b.id, 1000);
  }],
  ["Neha Kulkarni", "weekly babysitter, fully paid from wallet", async () => {
    const b = await book("Neha Kulkarni", "Kamala Iyer", { serviceType: "babysitter", scheduleType: "recurring", frequency: "weekly", startDate: startFrom(14), startTime: "15:00", endTime: "19:00", payType: "per_visit", payRate: 700 });
    await status(W["Kamala Iyer"], b.id, "accepted");
    const dates = pastDays(14).filter((d) => new Date(`${d}T00:00:00Z`).getUTCDay() === new Date(`${startFrom(14)}T00:00:00Z`).getUTCDay());
    await mark("Neha Kulkarni", b.id, dates);
    await upi("Kamala Iyer", "kamala.iyer@okhdfcbank");
    await payWallet("Neha Kulkarni", b.id);
  }],
  ["Rohit Sharma", "one-time driver, completed unpaid → deposit pays, 5★ review", async () => {
    const b = await book("Rohit Sharma", "Ramesh Jadhav", { serviceType: "driver", startDate: shift(-3), startTime: "09:00", endTime: "13:00", payType: "per_visit", payRate: 900, notes: "Airport drop and pick-up" });
    await status(W["Ramesh Jadhav"], b.id, "accepted");
    await mark("Rohit Sharma", b.id, [shift(-3)]);
    await upi("Ramesh Jadhav", "ramesh.jadhav@oksbi");
    await status(W["Ramesh Jadhav"], b.id, "completed");
    await review("Rohit Sharma", b.id, 5, "Very safe driver, reached the airport early. Highly recommended!");
  }],
  ["Priya Nair", "caregiver request waiting for the worker", async () => {
    await book("Priya Nair", "Lata Deshmukh", { serviceType: "caregiver", scheduleType: "recurring", frequency: "daily", startDate: shift(4), startTime: "09:00", endTime: "13:00", payType: "monthly", payRate: 12000, paidLeaves: 2, notes: "For my father, 78, recovering from knee surgery" });
  }],
  ["Sameer Joshi", "accepted maid + complaint", async () => {
    const b = await book("Sameer Joshi", "Anjali Shinde", { serviceType: "maid", scheduleType: "recurring", frequency: "daily", startDate: startFrom(6), startTime: "07:00", endTime: "09:00", payType: "per_visit", payRate: 250 });
    await status(W["Anjali Shinde"], b.id, "accepted");
    const days = pastDays(6);
    await mark("Sameer Joshi", b.id, days, [days[1]]);
    await complain("Sameer Joshi", "Anjali Shinde", b.id, "She came 45 minutes late three days in a row and left before finishing the utensils.");
  }],
  ["Ananya Rao", "declined by the worker (deposit returned)", async () => {
    const b = await book("Ananya Rao", "Vimal Gupta", { serviceType: "cook", scheduleType: "recurring", frequency: "daily", startDate: shift(2), startTime: "18:00", endTime: "20:00", payType: "per_visit", payRate: 400 });
    await status(W["Vimal Gupta"], b.id, "rejected");
  }],
  ["Vikram Singh", "cancelled by the household (deposit returned)", async () => {
    const b = await book("Vikram Singh", "Farida Shaikh", { serviceType: "babysitter", startDate: shift(3), startTime: "17:00", endTime: "21:00", payType: "per_visit", payRate: 800 });
    await status(H["Vikram Singh"], b.id, "cancelled");
  }],
  ["Kavya Deshpande", "hourly cook, paid + completed, 4★ review", async () => {
    const b = await book("Kavya Deshpande", "Harish Kulkarni", { serviceType: "cook", scheduleType: "hourly", hours: 3, startDate: shift(-2), startTime: "16:00", payType: "hourly", payRate: 260, notes: "Birthday party snacks for 15 people" });
    await status(W["Harish Kulkarni"], b.id, "accepted");
    await mark("Kavya Deshpande", b.id, [shift(-2)]);
    await upi("Harish Kulkarni", "harish.k@okicici");
    await payWallet("Kavya Deshpande", b.id);
    await status(W["Harish Kulkarni"], b.id, "completed");
    await review("Kavya Deshpande", b.id, 4, "Tasty food and very clean kitchen afterwards. Slightly late start.");
  }],
  ["Arjun Patil", "caregiver accepted, upcoming", async () => {
    const b = await book("Arjun Patil", "Mary D'Souza", { serviceType: "caregiver", scheduleType: "recurring", frequency: "daily", startDate: shift(1), startTime: "14:00", endTime: "18:00", payType: "monthly", payRate: 15000, paidLeaves: 2 });
    await status(W["Mary D'Souza"], b.id, "accepted");
  }],
  ["Ishita Banerjee", "maid accepted, unpaid days (balance due)", async () => {
    const b = await book("Ishita Banerjee", "Rukmini Naik", { serviceType: "maid", scheduleType: "recurring", frequency: "daily", startDate: startFrom(5), startTime: "10:00", endTime: "12:00", payType: "per_visit", payRate: 300 });
    await status(W["Rukmini Naik"], b.id, "accepted");
    await mark("Ishita Banerjee", b.id, pastDays(5));
  }],
  // Manoj Tiwari and Sneha Gokhale start with empty histories: use them to demo a booking live.
];

let ran = 0;
const failures = [];
for (const [household, label, fn] of SCENARIOS) {
  if (await Booking.exists({ household_id: H[household].id })) continue; // already seeded
  try {
    await fn();
    ran++;
    console.log(`  ✓ ${household}: ${label}`);
  } catch (err) {
    failures.push(`${household}: ${err.message}`);
    console.log(`  ✗ ${household}: ${label} — ${err.message}`);
  }
}

console.log(`\nWorkers: ${Object.keys(W).length} (${newWorkers} new) · Households: ${Object.keys(H).length} (${newHouseholds} new, ₹${WALLET_CREDIT} demo credit each) · Scenarios run: ${ran}`);
console.log("Password for every demo account: the DEMO_PASSWORD value in .env");
console.log("Households:", Object.values(H).map((h) => h.email).join(", "));
console.log("Workers:   ", Object.values(W).map((w) => w.email).join(", "));
await mongoose.disconnect();
process.exit(failures.length ? 1 : 0);
