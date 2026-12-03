import request from "supertest";
import { describe, expect, it } from "vitest";
import { claimsSuccess, NO_ACTION_MESSAGE } from "../../src/chat/guardrails/claims.js";
import { callTool, FakeGateway, makeDeps, parseSse, say, ScriptedLlm, tokenFor } from "../helpers.js";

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

const WORKER = "c".repeat(24);
const BOOKING = "d".repeat(24);
const myBookings = { ok: true, status: 200, data: { data: [{ id: BOOKING, worker_id: WORKER, worker_name: "Sunita Devi", status: "cancelled" }] } };

describe("false 'I handled it' claims are caught", () => {
  it("the real reply that claimed a complaint was forwarded without any tool", () => {
    for (const t of [
      "Yes, I've forwarded your complaint about Sunita Devi being rude to the SahaAI support team.",
      "I've already logged your complaint about Sunita Devi being rude, and the support team is reviewing it.",
      "Your complaint has been filed.",
      "मैंने आपकी शिकायत दर्ज कर दी है।",
      "complaint register ho gayi hai",
      "Your booking for Sunita Devi (maid) tomorrow morning (7 am – 11 am) is confirmed.",
    ]) expect(claimsSuccess(t), t).toBe(true);
  });
  it("explanations of how complaints work are not claims", () => {
    for (const t of [
      "Complaints are reviewed by the SahaAI team once filed.",
      "You can file a complaint from the booking page.",
      "Your booking is confirmed once the worker accepts it.",
    ]) expect(claimsSuccess(t), t).toBe(false);
  });
  it("a reply claiming a complaint was forwarded, with no tool call, is replaced", async () => {
    const llm = new ScriptedLlm([say("Yes, I've forwarded your complaint to the SahaAI support team.")]);
    const { app } = makeDeps({ llm });
    const text = parseSse((await chat(app, tokenFor("household"), "did you file my complaint?")).body as string).text;
    expect(text).toBe(NO_ACTION_MESSAGE);
  });
});

describe("file_complaint", () => {
  it("finds the worker by name among the household's bookings and files it as the caller", async () => {
    const gateway = new FakeGateway((path) =>
      path === "/api/v1/bookings/my" ? myBookings : { ok: true, status: 201, data: { data: { id: "cmp1", status: "open" } } },
    );
    const llm = new ScriptedLlm([
      callTool("file_complaint", { workerName: "सुनीता देवी", description: "She was rude to my mother." }),
      (m) => {
        const t = m.filter((x) => x.role === "tool").at(-1)!;
        expect(t.content).toContain('"filed":true');
        return say("Your complaint about Sunita Devi has been filed. You can see it under Complaints.");
      },
    ]);
    const { app } = makeDeps({ llm, gateway });
    const token = tokenFor("household");
    const text = parseSse((await chat(app, token, "सुनीता देवी rude थी, शिकायत दर्ज करो")).body as string).text;
    const post = gateway.calls.find((c) => c.path === "/api/v1/complaints")!;
    expect(post).toMatchObject({ method: "POST", token, body: { workerId: WORKER, bookingId: BOOKING, description: "She was rude to my mother." } });
    expect(text).toContain("has been filed"); // allowed: backed by a real tool success
  });

  it("an unknown worker name files nothing and says so", async () => {
    const gateway = new FakeGateway(() => myBookings);
    const llm = new ScriptedLlm([callTool("file_complaint", { workerName: "Radha", description: "late every day" }), say("I've filed it.")]);
    const { app } = makeDeps({ llm, gateway });
    const text = parseSse((await chat(app, tokenFor("household"), "complain about Radha")).body as string).text;
    expect(gateway.calls.some((c) => c.path === "/api/v1/complaints")).toBe(false);
    expect(text).not.toBe("I've filed it.");
  });

  it("workers can't file complaints", async () => {
    const gateway = new FakeGateway();
    const llm = new ScriptedLlm([callTool("file_complaint", { workerId: WORKER, description: "test test" }), say("Filed.")]);
    const { app } = makeDeps({ llm, gateway });
    await chat(app, tokenFor("worker"), "file a complaint");
    expect(gateway.calls).toHaveLength(0);
  });
});

describe("money needs a yes in a later message", () => {
  const api = (path: string) =>
    path.includes("/salary")
      ? { ok: true, status: 200, data: { data: { month: "2026-11", balance_due: 3000 } } }
      : path === "/api/v1/wallet"
        ? { ok: true, status: 200, data: { data: { balance: 5000, payout_method: { label: "UPI sunita@okaxis" } } } }
        : { ok: true, status: 201, data: { data: { id: "p1" } } };

  it("salary from the wallet: preview, then yes, then paid once", async () => {
    const gateway = new FakeGateway(api);
    const llm = new ScriptedLlm([
      callTool("preview_salary_payment", { bookingId: BOOKING }),
      say("₹3000 for November will be paid from your wallet. Shall I pay?"),
      callTool("confirm_payment", {}),
      say("Paid ₹3000 to Sunita Devi."),
      callTool("confirm_payment", {}),
      say("Paid again."),
    ]);
    const { app } = makeDeps({ llm, gateway });
    const token = tokenFor("household");
    await chat(app, token, "pay Sunita's salary from my wallet");
    expect(gateway.calls.some((c) => c.path === "/api/v1/payments/wallet")).toBe(false); // nothing paid before the yes
    await chat(app, token, "haan");
    await chat(app, token, "yes");
    const pays = gateway.calls.filter((c) => c.path === "/api/v1/payments/wallet");
    expect(pays).toHaveLength(1);
    expect(pays[0]!.body).toEqual({ bookingId: BOOKING, month: "2026-11", amount: 3000 });
  });

  it("paying in the same reply as the preview is refused", async () => {
    const gateway = new FakeGateway(api);
    const llm = new ScriptedLlm([
      callTool("preview_salary_payment", { bookingId: BOOKING }),
      callTool("confirm_payment", {}, "call_2"),
      say("Paid!"),
    ]);
    const { app } = makeDeps({ llm, gateway });
    await chat(app, tokenFor("household"), "pay her");
    expect(gateway.calls.some((c) => c.path === "/api/v1/payments/wallet")).toBe(false);
  });

  it("worker withdrawal: preview, then yes, then sent", async () => {
    const gateway = new FakeGateway(api);
    const llm = new ScriptedLlm([
      callTool("preview_withdrawal", {}),
      say("₹5000 will go to UPI sunita@okaxis. Send it?"),
      callTool("confirm_payment", {}),
      say("Sent."),
    ]);
    const { app } = makeDeps({ llm, gateway });
    const token = tokenFor("worker");
    await chat(app, token, "withdraw my money");
    await chat(app, token, "हो");
    const w = gateway.calls.find((c) => c.path === "/api/v1/wallet/withdraw")!;
    expect(w.body).toEqual({ amount: 5000 });
  });
});
