import request from "supertest";
import { describe, expect, it } from "vitest";
import { toolSpecsForRole } from "../../src/chat/tools.js";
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

const BOOKING = "c".repeat(24);
const salary = {
  month: "2026-11",
  pay_terms: { pay_type: "monthly", pay_rate: 6500, paid_leaves: 2 },
  earned: 1733.33,
  projected: 2600,
  paid: 500,
  balance_due: 1233.33,
  daily: Array.from({ length: 30 }, (_, i) => ({ date: `2026-11-${String(i + 1).padStart(2, "0")}`, state: "present" })),
};

describe("salary & payment tools", () => {
  it("get_salary is offered to households and workers, not admins", () => {
    expect(toolSpecsForRole("household").map((t) => t.name)).toContain("get_salary");
    expect(toolSpecsForRole("worker").map((t) => t.name)).toContain("get_salary");
    expect(toolSpecsForRole("admin").map((t) => t.name)).not.toContain("get_salary");
    expect(toolSpecsForRole("worker").map((t) => t.name)).not.toContain("record_cash_payment");
    expect(toolSpecsForRole("household").map((t) => t.name)).not.toContain("make_payment");
  });

  it("get_salary calls the salary endpoint with the user's JWT and gives the model totals only", async () => {
    const gateway = new FakeGateway(() => ({ ok: true, status: 200, data: salary }));
    const llm = new ScriptedLlm([
      callTool("get_salary", { bookingId: BOOKING, month: "2026-11" }),
      say("You owe ₹1,233.33 for November."),
    ]);
    const { app } = makeDeps({ llm, gateway });
    const token = tokenFor("household");
    const res = await chat(app, token, "how much do I owe my maid this month?");
    expect(gateway.calls[0]).toMatchObject({ method: "GET", path: `/api/v1/bookings/${BOOKING}/salary?month=2026-11`, token });
    const toolMsg = llm.calls[1]!.messages.find((m) => m.role === "tool")!;
    expect(toolMsg.content).toContain("1233.33");
    expect(toolMsg.content).not.toContain("2026-11-30"); // day-by-day list not sent to the model
    expect(parseSse(res.body as string).text).toBe("You owe ₹1,233.33 for November.");
  });

  it("record_cash_payment posts to /payments/cash; a success claim is allowed only after it succeeded", async () => {
    const gateway = new FakeGateway(() => ({ ok: true, status: 201, data: { id: "p1", status: "paid", method: "cash", amount: 500 } }));
    const llm = new ScriptedLlm([
      callTool("record_cash_payment", { bookingId: BOOKING, amount: 500, note: "Paid on Sunday" }),
      say("Done! I've recorded the ₹500 cash payment."),
    ]);
    const { app } = makeDeps({ llm, gateway });
    const res = await chat(app, tokenFor("household"), "I paid her 500 in cash, record it");
    expect(gateway.calls[0]).toMatchObject({ method: "POST", path: "/api/v1/payments/cash", body: { bookingId: BOOKING, amount: 500 } });
    expect(parseSse(res.body as string).text).toBe("Done! I've recorded the ₹500 cash payment.");
  });

  it("a failed cash record is disclosed and the false claim replaced", async () => {
    const gateway = new FakeGateway(() => ({ ok: false, status: 400, data: { message: "Set the salary for this booking first" } }));
    const llm = new ScriptedLlm([callTool("record_cash_payment", { bookingId: BOOKING, amount: 500 }), say("I've recorded the payment.")]);
    const { app } = makeDeps({ llm, gateway });
    const text = parseSse((await chat(app, tokenFor("household"), "record 500 cash")).body as string).text;
    expect(text).not.toBe("I've recorded the payment.");
    expect(text).toMatch(/record cash payment|No change was made/i);
  });
});
