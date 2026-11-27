import { maskPii } from "./pii.js";

export const SAFE_REFUSAL =
  "I can't share that response. I can help with finding workers, bookings, attendance, payments and reviews on SahaAI.";

const RULES: { reason: string; re: RegExp }[] = [
  {
    reason: "secret_leak",
    re: /\b(?:gsk_[A-Za-z0-9]{16,}|sk-[A-Za-z0-9]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/,
  },
  {
    reason: "harassment",
    re: /\b(?:kill yourself|you(?:'re| are) (?:a )?(?:stupid|worthless) (?:idiot|bitch)|i hate (?:all )?(?:muslims|hindus|christians|dalits|women|men))\b/i,
  },
  {
    reason: "violence",
    re: /\b(?:how to (?:make|build) (?:a )?(?:bomb|weapon)|hurt (?:the|your) (?:maid|worker|child))\b/i,
  },
];

export interface ModerationResult {
  allowed: boolean;
  text: string;
  reason?: string;
}

/**
 * Runs on the COMPLETE model output before any byte is streamed to the client.
 * `canaries` are strings that must never appear (system-prompt canary, data-delimiter nonce).
 */
export const moderateOutput = (text: string, canaries: string[] = []): ModerationResult => {
  if (canaries.some((c) => c && text.includes(c))) {
    return { allowed: false, text: SAFE_REFUSAL, reason: "prompt_leak" };
  }
  for (const { reason, re } of RULES) {
    if (re.test(text)) return { allowed: false, text: SAFE_REFUSAL, reason };
  }
  return { allowed: true, text: maskPii(text) };
};
