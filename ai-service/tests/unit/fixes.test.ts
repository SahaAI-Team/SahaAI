import request from "supertest";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { claimsSuccess, enforceActionClaims, NO_ACTION_MESSAGE } from "../../src/chat/guardrails/claims.js";
import { failureMessage } from "../../src/chat/routes.js";
import { buildSystemPrompt, FALLBACK_MESSAGE } from "../../src/chat/systemPrompt.js";
import { toolSpecsForRole } from "../../src/chat/tools.js";
import { hasNoAvailability, matchesCity, Retriever } from "../../src/rag/retriever.js";
import { LlmError, nullableOptionals } from "../../src/infra/llm.js";
import { processAnalysis } from "../../src/nlp/service.js";
import { cosine01 } from "../../src/rag/mongoVectorStore.js";
import { workerEmbeddingText } from "../../src/rag/indexing.js";
import { callTool, FakeGateway, FakeStore, fakeEmbedder, makeDeps, parseSse, say, ScriptedLlm, tokenFor, workerHit } from "../helpers.js";

const read = { tool: "search_knowledge", mutating: false, ok: true, detail: "ok" };

const chat = (app: Parameters<typeof request>[0], token: string, message: string) =>
  request(app)
    .post("/ai/chat")
    .set("Authorization", `Bearer ${token}`)
    .send({ message })
    .buffer(true)
    .parse((res, cb) => {
      let d = "";
      res.on("data", (c) => (d += c));
      res.on("end", () => cb(null, d));
    });

describe("fix: knowledge (RAG) answers are not mistaken for false success claims", () => {
  it.each([
    "Once the worker accepts, the booking is confirmed.",
    "Attendance is recorded by the owner for each day of the booking.",
    "After a booking is marked completed you can leave a review.",
    "A household can cancel a booking while it is pending or accepted.",
    "Hourly bookings are billed at the worker's hourly rate.",
    "If the owner was not home, the worker can request attendance and the owner approves it.",
  ])("leaves %j untouched", (answer) => {
    expect(enforceActionClaims(answer, [read])).toBe(answer);
  });

  it.each([
    "Your booking is confirmed!",
    "Done! I've booked Asha for Monday.",
    "I have cancelled the booking.",
    "Great, it has been submitted.",
    "Payment processed successfully.",
    "You're all set.",
  ])("still catches the false claim %j", (claim) => {
    expect(claimsSuccess(claim)).toBe(true);
    expect(enforceActionClaims(claim, [read])).toBe(NO_ACTION_MESSAGE);
  });

  it("end to end: a knowledge question answered from retrieved docs reaches the user intact", async () => {
    const answer =
      "Once the worker accepts your request, the booking is confirmed. You can cancel while it is pending or accepted.";
    const llm = new ScriptedLlm([callTool("search_knowledge", { query: "how does booking work" }), say(answer)]);
    const doc = { id: "d1", title: "How booking works", content: "...", updatedAt: new Date(), similarity: 0.9 };
    const { app } = makeDeps({ llm, store: new FakeStore([], [doc]) });
    const sse = parseSse((await chat(app, tokenFor("household"), "how does booking work?")).body as string);
    expect(sse.text).toBe(answer);
  });
});

describe("fix: null tool arguments from the model", () => {
  it("schemas sent to the model accept null for optional fields", () => {
    const s = nullableOptionals(z.object({ query: z.string(), city: z.string().optional(), k: z.number().default(3) }));
    expect(s.safeParse({ query: "x", city: null, k: null }).success).toBe(true);
    expect(s.safeParse({ city: null }).success).toBe(false); // required stays required
  });

  it("a find_workers call with null filters still runs the search", async () => {
    const llm = new ScriptedLlm([
      callTool("find_workers", { query: "maid in Pune", serviceType: null, city: null, day: null, slot: null }),
      say("I found a few maids for you."),
    ]);
    const { app } = makeDeps({ llm });
    await chat(app, tokenFor("household"), "find a maid");
    const toolMsg = llm.calls[1]!.messages.find((m) => m.role === "tool")!;
    expect(toolMsg.content).toContain('"ok":true');
  });

  it("booking with null optionals is forwarded without the nulls", async () => {
    const gateway = new FakeGateway(() => ({ ok: true, status: 201, data: { data: { shortfall: 0 } } }));
    const llm = new ScriptedLlm([
      callTool("preview_booking", {
        workerId: "b".repeat(24),
        serviceType: "maid",
        startDate: "2026-02-01",
        endDate: null,
        notes: null,
      }),
      say("Shall I confirm?"),
      callTool("create_booking", {}),
      say("Your booking request has been sent."),
    ]);
    const { app } = makeDeps({ llm, gateway });
    const token = tokenFor("household");
    await chat(app, token, "book her");
    await chat(app, token, "yes");
    expect(gateway.calls).toHaveLength(2);
    expect(gateway.calls[0]!.body).not.toHaveProperty("endDate");
    expect(gateway.calls[1]!.path).toBe("/api/v1/bookings");
    expect(gateway.calls[1]!.body).not.toHaveProperty("endDate");
  });
});

describe("fix: clear messages when the LLM is unavailable", () => {
  it("invalid/revoked API key is explained instead of a generic error", async () => {
    const llm = new ScriptedLlm([new LlmError("auth", "401 Invalid API Key")]);
    const { app } = makeDeps({ llm });
    const sse = parseSse((await chat(app, tokenFor("household"), "hi")).body as string);
    expect(sse.text).toContain("GROQ_API_KEY");
    expect(sse.done.degraded).toBe(true);
  });
  it("maps error kinds to messages", () => {
    expect(failureMessage(new LlmError("rate_limit", "429"))).toMatch(/busy/);
    expect(failureMessage(new Error("boom"))).toBe(FALLBACK_MESSAGE);
  });
  it("NLP: with no model available the reliability score is still recomputed from the rating", async () => {
    const emitted: string[] = [];
    const out = await processAnalysis(
      {
        llm: new ScriptedLlm([new LlmError("auth", "GROQ_API_KEY is not set")]),
        analysisRepo: { save: async () => undefined },
        bus: { emitReliabilityRecompute: async (e) => void emitted.push(e.workerId) },
        log: { info() {}, warn() {}, error() {} },
      },
      { source: "review", sourceId: "r1", workerId: "a".repeat(24), text: "great", rating: 5 },
    );
    expect(out).toBe("failed");
    expect(emitted).toEqual(["a".repeat(24)]);
  });
});

describe("fix: in-process vector search fallback", () => {
  it("cosine01 is 1 for identical, 0.5 for orthogonal, 0 for opposite vectors", () => {
    expect(cosine01([1, 0], [1, 0])).toBeCloseTo(1, 6);
    expect(cosine01([1, 0], [0, 1])).toBeCloseTo(0.5, 6);
    expect(cosine01([1, 0], [-1, 0])).toBeCloseTo(0, 6);
    expect(cosine01([], [1])).toBe(0);
  });
  it("embedding text is built from the searchable profile fields", () => {
    expect(
      workerEmbeddingText({
        service_type: "maid",
        skills: ["cleaning", "laundry"],
        bio: null,
        city: "Pune",
        area: "Baner",
      }),
    ).toBe("maid. cleaning, laundry. Pune. Baner");
  });
});

describe("fix: formatted knowledge answers survive the action-claims guardrail", () => {
  const table =
    "| Status | Meaning |\n|---|---|\n| Pending | Your request is created and waiting for the worker |\n| Accepted | Your booking is confirmed |";
  const steps =
    "1. Your booking request is sent to the worker.\n2. The worker accepts → your booking is confirmed.\n3. The worker marks it completed.";

  it.each([table, steps])("leaves a table/list answer grounded in search_knowledge intact", (answer) => {
    expect(enforceActionClaims(answer, [read])).toBe(answer);
  });

  it("still catches first-person claims inside a list", () => {
    expect(enforceActionClaims("- I've booked Asha for Monday.", [read])).toBe(NO_ACTION_MESSAGE);
  });

  it("without a knowledge lookup, a list claiming the user's booking is confirmed is still blocked", () => {
    expect(enforceActionClaims("- Your booking is confirmed", [])).toBe(NO_ACTION_MESSAGE);
  });
});

describe("fix: worker search does not silently drop matches", () => {
  it("matches city by containment and keeps workers with no availability set", async () => {
    const store = new FakeStore([
      workerHit({ id: "full-city", userId: "1".repeat(24), city: "Pune, Maharashtra" }),
      workerHit({ id: "no-avail", userId: "2".repeat(24), city: "pune", availability: {} }),
      workerHit({ id: "busy", userId: "3".repeat(24), city: "Pune", availability: { tuesday: ["morning"] } }),
      workerHit({ id: "elsewhere", userId: "4".repeat(24), city: "Mumbai" }),
    ]);
    const r = new Retriever(fakeEmbedder, store);
    const res = await r.retrieveWorkers({
      target: "workers",
      query: "maid",
      k: 5,
      filters: { serviceType: "maid", city: "Pune", availability: { day: "monday", slot: "morning" } },
    });
    expect(res.map((x) => x.id).sort()).toEqual(["full-city", "no-avail"]);
  });

  it("matchesCity / hasNoAvailability", () => {
    expect(matchesCity("Pune, Maharashtra", "pune")).toBe(true);
    expect(matchesCity("Pune", "Pune, Maharashtra")).toBe(true);
    expect(matchesCity("Mumbai", "Pune")).toBe(false);
    expect(matchesCity(null, "Pune")).toBe(false);
    expect(hasNoAvailability({})).toBe(true);
    expect(hasNoAvailability(null)).toBe(true);
    expect(hasNoAvailability({ monday: [] })).toBe(true);
    expect(hasNoAvailability({ monday: ["morning"] })).toBe(false);
  });
});

describe("fix: the model is told to use the knowledge base", () => {
  it("system prompt and tool description point policy questions at search_knowledge", () => {
    expect(buildSystemPrompt({ role: "household", nonce: "n" })).toMatch(/call search_knowledge FIRST/);
    expect(toolSpecsForRole("worker").find((t) => t.name === "search_knowledge")?.description).toMatch(/before answering/);
  });
});
