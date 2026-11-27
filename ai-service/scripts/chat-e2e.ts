/**
 * Chatbot end-to-end check WITHOUT a Groq key: a scripted "model" drives the real agent loop,
 * so this exercises the real embedder, MongoDB vector search (Atlas or in-process fallback),
 * guardrails and real calls into the running backend with a real user's JWT.
 *
 *   (backend running on GATEWAY_BASE_URL, MongoDB reachable, maids seeded)
 *   npm run test:chat-e2e
 */
import "dotenv/config";
import mongoose from "mongoose";
import { createApp } from "../src/app.js";
import { HttpGatewayClient } from "../src/chat/gateway.js";
import { loadConfig } from "../src/config.js";
import { createBackground } from "../src/deps.js";
import { MiniLmEmbedder } from "../src/infra/embedder.js";
import { LocalEventBus } from "../src/infra/events.js";
import { MemoryKV } from "../src/infra/kv.js";
import type { LlmClient, LlmMessage, LlmResult, ToolSpec } from "../src/infra/llm.js";
import { logger } from "../src/infra/logger.js";
import { ensureRagIndex, type IndexStatus } from "../src/rag/indexing.js";
import { MongoVectorStore } from "../src/rag/mongoVectorStore.js";
import { Retriever } from "../src/rag/retriever.js";

const config = loadConfig();
const API = `${config.GATEWAY_BASE_URL}/api/v1`;
let failures = 0;
const check = (name: string, ok: unknown, detail = "") => {
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${!ok && detail ? `  -> ${detail}` : ""}`);
  if (!ok) failures++;
};

type Step = (messages: LlmMessage[], tools?: ToolSpec[]) => LlmResult;
/** Plays the role of the LLM: each step sees the real conversation (incl. real tool results). */
class ScriptedModel implements LlmClient {
  constructor(private steps: Step[]) {}
  async chat(messages: LlmMessage[], opts: { tools?: ToolSpec[] } = {}) {
    const step = this.steps.shift();
    if (!step) throw new Error("script exhausted");
    return step(messages, opts.tools);
  }
}
const lastTool = (m: LlmMessage[]) => {
  const t = [...m].reverse().find((x) => x.role === "tool");
  const body = t?.content.split("\n").slice(1, -1).join("\n") ?? "{}"; // strip the data boundary lines
  return JSON.parse(body) as { ok: boolean; data?: any; error?: string };
};
const call = (name: string, args: unknown): LlmResult => ({
  content: "",
  toolCalls: [{ id: `c_${name}`, name, args }],
});
const say = (content: string): LlmResult => ({ content, toolCalls: [] });

const api = async (method: string, path: string, body?: unknown, token?: string) => {
  const r = await fetch(API + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: r.status, json: (await r.json().catch(() => null)) as any };
};

const sse = (text: string) => {
  const ev = text
    .split("\n\n")
    .filter(Boolean)
    .map((b) => ({
      event: /^event: (.+)$/m.exec(b)?.[1],
      data: JSON.parse(/^data: (.+)$/m.exec(b)?.[1] ?? "null"),
    }));
  return {
    text: ev
      .filter((e) => e.event === "token")
      .map((e) => e.data.text)
      .join(""),
    workers: ev.find((e) => e.event === "workers")?.data.workers ?? [],
    done: ev.find((e) => e.event === "done")?.data,
  };
};

await mongoose.connect(config.MONGODB_URI, { dbName: config.MONGODB_DB });
const embedder = new MiniLmEmbedder(config.EMBEDDING_MODEL);
const status: IndexStatus = { state: "pending" };
await ensureRagIndex(embedder, logger, status);
check("RAG index builds (FAQ seeded, profiles embedded)", status.state === "ready", JSON.stringify(status));

const model = new ScriptedModel([]);
const app = createApp({
  config,
  kv: new MemoryKV(),
  bus: new LocalEventBus(async () => undefined),
  llm: model,
  retriever: new Retriever(embedder, new MongoVectorStore(logger)),
  gateway: new HttpGatewayClient(config.GATEWAY_BASE_URL),
  analysisRepo: { save: async () => undefined },
  log: logger,
  background: createBackground(),
});
const server = app.listen(0);
const port = (server.address() as { port: number }).port;
const chat = async (token: string, message: string, steps: Step[]) => {
  (model as any).steps = steps;
  const r = await fetch(`http://localhost:${port}/ai/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ message, sessionId: "e2e" }),
  });
  return sse(await r.text());
};

// a real household account
const run = Date.now().toString(36);
const testPassword = `T${crypto.randomUUID()}!a1`; // throwaway account: random password every run
await api("POST", "/auth/register", {
  fullName: "Chat Tester",
  email: `chat.${run}@test.local`,
  password: testPassword,
});
const hhLogin = (await api("POST", "/auth/login", { email: `chat.${run}@test.local`, password: testPassword })).json.data;
const HH = hhLogin.accessToken;

// Bookings need a deposit from the household's wallet: give the test household ₹5,000
// (same shape the backend's wallet service writes: one ledger line + the wallet balance).
{
  const userId = new mongoose.Types.ObjectId(hhLogin.user.id);
  await mongoose.connection.db!.collection("ledgerentries").insertOne({
    user_id: userId,
    type: "topup",
    amount_paise: 500_000,
    held_paise: 0,
    ref: `chat-e2e:credit:${run}`,
    note: "chat e2e test credit",
    booking_id: null,
    payment_id: null,
    payout_id: null,
    created_at: new Date(),
  });
  await mongoose.connection.db!.collection("wallets").updateOne(
    { user_id: userId },
    { $inc: { balance_paise: 500_000, held_paise: 0 }, $setOnInsert: { auto_payout: true, payout_method: null } },
    { upsert: true },
  );
}

console.log("\n1) Worker recommendation (find_workers -> vector search)");
let found: any[] = [];
const r1 = await chat(HH, "Find me a maid in Pune with deep cleaning experience", [
  () =>
    call("find_workers", {
      query: "maid with deep cleaning experience",
      serviceType: "maid",
      city: "Pune",
      day: null,
      slot: null,
    }),
  (m) => {
    found = lastTool(m).data ?? [];
    return say(
      `I found ${found.length} maids in Pune; ${found[0]?.name} has the most relevant deep-cleaning experience.`,
    );
  },
]);
check(
  "tool returned Pune maids",
  found.length > 0 && found.every((w) => w.city === "Pune" && w.serviceType === "maid"),
  JSON.stringify(found).slice(0, 200),
);
check(
  "best match mentions deep cleaning",
  (found[0]?.skills ?? []).includes("deep cleaning"),
  JSON.stringify(found[0]),
);
check(
  "recommendation cards streamed to the UI",
  r1.workers.length === found.length && r1.workers[0].full_name,
  JSON.stringify(r1.workers).slice(0, 200),
);
check("reply delivered", r1.text.startsWith(`I found ${found.length}`), r1.text);

console.log("\n2) Knowledge question (search_knowledge -> FAQ docs)");
let docs: any[] = [];
const r2 = await chat(HH, "What happens if I'm not home to mark my maid's attendance?", [
  () => call("search_knowledge", { query: "owner not home to mark attendance" }),
  (m) => {
    docs = lastTool(m).data ?? [];
    return say(
      "If you weren't home, your maid can request attendance for that day with a short note. Once you approve it, the day is marked present; if you reject it, it is recorded as absent.",
    );
  },
]);
check(
  "relevant FAQ doc retrieved first",
  /attendance/i.test(docs[0]?.title ?? ""),
  JSON.stringify(docs.map((d) => d.title)),
);
check(
  "knowledge answer reaches the user unmodified",
  r2.text.startsWith("If you weren't home") && !r2.done?.blocked,
  r2.text,
);

console.log("\n3) Booking in two turns: preview + read-back, then the user's yes (create_booking)");
const target = r1.workers[0];
const r3a = await chat(HH, "Book her for a one-time cleaning next Monday", [
  () =>
    call("preview_booking", {
      workerId: target.user_id,
      workerName: target.full_name,
      serviceType: "maid",
      scheduleType: "one_time",
      // seeded maids work Mon-Sat mornings: skip Sundays so availability always fits
      startDate: (() => {
        const d = new Date(Date.now() + 6 * 864e5);
        if (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
        return d.toISOString().slice(0, 10);
      })(),
      startTime: "08:00",
      endTime: "10:00",
      notes: null,
    }),
  (m) => {
    const t = lastTool(m);
    return say(t.ok ? `Deposit ${t.data?.deposit?.amount}. Shall I confirm?` : "Sorry, that didn't work.");
  },
]);
check("preview returns the deposit and asks to confirm", /Deposit \d+.*Shall I confirm\?/.test(r3a.text), r3a.text);
const before = await api("GET", "/bookings/my", undefined, HH);
check("nothing booked before the user says yes", (before.json?.data?.length ?? 0) === 0, JSON.stringify(before.json).slice(0, 120));
const r3 = await chat(HH, "haan, book kar do", [
  () => call("create_booking", {}),
  (m) => (lastTool(m).ok ? say("Your booking request has been sent to the worker.") : say("Sorry, that didn't work.")),
]);
const mine = await api("GET", "/bookings/my", undefined, HH);
check(
  "booking really created in the backend",
  mine.json?.data?.length === 1 && mine.json.data[0].worker_id === target.user_id,
  JSON.stringify(mine.json).slice(0, 200),
);
check(
  "success message allowed (backed by a real tool success)",
  r3.text === "Your booking request has been sent to the worker.",
  r3.text,
);

console.log("\n4) Server-side permission + honest failure");
const r4 = await chat(HH, "Mark today present", [
  () =>
    call("mark_attendance", {
      bookingId: mine.json.data[0].id,
      date: new Date().toISOString().slice(0, 10),
      status: "present",
    }),
  () => say("Done! I've marked today as present."),
]);
check(
  "backend refusal (booking not accepted) is disclosed, false claim replaced",
  /wasn't able to complete/.test(r4.text) && /only available for accepted/.test(r4.text),
  r4.text,
);

// Sample maid from `npm run seed`; her password comes from SEED_MAID_PASSWORD (skipped if unset)
const workerLogin = process.env.SEED_MAID_PASSWORD
  ? await api("POST", "/auth/login", { email: "sunita.devi@sahaai.test", password: process.env.SEED_MAID_PASSWORD })
  : { json: null };
if (workerLogin.json?.data) {
  const r5 = await chat(workerLogin.json.data.accessToken, "book a cook for me", [
    () => call("create_booking", {}),
    () => say("I've booked a cook for you!"),
  ]);
  check("worker role cannot use household-only tools", /not permitted/.test(r5.text), r5.text);
}

server.close();
await mongoose.disconnect();
console.log(failures ? `\n${failures} chat check(s) FAILED` : "\nall chat checks passed");
process.exitCode = failures ? 1 : 0;
