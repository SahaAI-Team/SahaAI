import { describe, expect, it } from "vitest";
import { enforceActionClaims, NO_ACTION_MESSAGE } from "../../src/chat/guardrails/claims.js";
import { buildSystemPrompt } from "../../src/chat/systemPrompt.js";
import { failureMessage } from "../../src/chat/routes.js";
import { LlmError } from "../../src/infra/llm.js";

const read = { tool: "search_knowledge", mutating: false, ok: true, detail: "ok" };

describe("false success claims in Hindi, Marathi and Hinglish", () => {
  it.each([
    "आपकी बुकिंग कन्फर्म हो गई है।",
    "मैंने बुकिंग कर दी है।",
    "भुगतान सफलतापूर्वक हो गया।",
    "हाज़िरी लगा दी है।",
    "तुमचे बुकिंग निश्चित झाले आहे.",
    "मी विनंती पाठवली आहे.",
    "पेमेंट यशस्वीरित्या झाले.",
    "booking ho gayi hai",
    "maine booking kar di",
    "- मैंने बुकिंग कर दी है",
  ])("blocks %j when no action succeeded", (claim) => {
    expect(enforceActionClaims(claim, [read])).toBe(NO_ACTION_MESSAGE);
  });

  it.each([
    "स्वीकार करने पर बुकिंग पक्की हो जाती है।",
    "घर वाले बुकिंग रद्द कर सकते हैं।",
    "हाज़िरी सिर्फ़ मालिक लगा सकता है।",
    "स्वीकारल्यावर बुकिंग निश्चित होते.",
    "पूर्ण झालेले बुकिंग रद्द करता येत नाही.",
    "बुकिंग रद्द केले जाऊ शकत नाही.",
    "| स्वीकार | बुकिंग पक्की हो जाती है |",
    "booking accept hone ke baad pakki hoti hai",
    "1. वर्कर रिक्वेस्ट स्वीकार करता है → बुकिंग पक्की हो गई",
  ])("leaves the knowledge answer %j untouched", (answer) => {
    expect(enforceActionClaims(answer, [read])).toBe(answer);
  });

  it("a real successful action may be confirmed in Hindi", () => {
    const ok = { tool: "create_booking", mutating: true, ok: true, detail: "ok" };
    expect(enforceActionClaims("आपकी बुकिंग रिक्वेस्ट भेज दी गई है।", [ok])).toBe("आपकी बुकिंग रिक्वेस्ट भेज दी गई है।");
  });
});

describe("language plumbing", () => {
  it("system prompt names the app language", () => {
    expect(buildSystemPrompt({ role: "worker", nonce: "n", lang: "mr" })).toMatch(/Marathi \(मराठी\)/);
    expect(buildSystemPrompt({ role: "worker", nonce: "n" })).toMatch(/set to English/);
  });
  it("failure messages are localised (the key error stays in English for the admin)", () => {
    expect(failureMessage(new LlmError("rate_limit", "x"), "hi")).toMatch(/व्यस्त/);
    expect(failureMessage(new Error("x"), "mr")).toMatch(/अडचण/);
    expect(failureMessage(new LlmError("auth", "x"), "hi")).toMatch(/GROQ_API_KEY/);
  });
});
