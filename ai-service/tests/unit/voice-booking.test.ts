import { describe, expect, it } from "vitest";
import { devanagariToLatin, nameScore } from "../../src/chat/names.js";
import { retryAfterMs } from "../../src/infra/llm.js";

describe("worker names said in any script", () => {
  it("transliterates Devanagari names", () => {
    expect(devanagariToLatin("सुनीता देवी")).toBe("sunita devi");
    expect(devanagariToLatin("लक्ष्मी")).toBe("lakshmi");
    expect(devanagariToLatin("राधा नायर")).toBe("radha nayar");
  });
  it("matches Hindi, Marathi case endings and spelling variants to the stored name", () => {
    for (const said of ["सुनीता देवी", "सुनीता देवींना", "Suneeta Devi", "sunita devi ko"]) {
      expect(nameScore(said, "Sunita Devi")).toBe(1);
      expect(nameScore(said, "Sunita Devi")).toBeGreaterThan(nameScore(said, "Sunita Pawar"));
    }
    expect(nameScore("Laxmi", "Lakshmi Iyer")).toBeGreaterThan(0);
    expect(nameScore("सुनीता देवी", "Anita Desai")).toBe(0);
    expect(nameScore("राधा", "Sunita Devi")).toBe(0);
  });
});

describe("Groq per-minute limit", () => {
  it("reads how long to wait from the error", () => {
    expect(retryAfterMs("Please try again in 10.68s. Need more tokens?")).toBe(10_980);
    expect(retryAfterMs("try again in 350ms")).toBe(650);
    expect(retryAfterMs("try again in 1m2.5s")).toBe(62_800);
    expect(retryAfterMs("quota exceeded")).toBeNull();
  });
});
