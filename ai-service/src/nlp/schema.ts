import { z } from "zod";

export const SENTIMENTS = ["positive", "neutral", "negative"] as const;
export const CATEGORIES = [
  "punctuality",
  "work_quality",
  "behavior_conduct",
  "safety_security",
  "theft_or_misconduct",
  "payment_dispute",
  "communication",
  "other",
] as const;

/**
 * Severity rubric (0-1). Embedded verbatim in the analyzer prompt, so the model and
 * reviewers share one definition. Change it here only.
 */
export const SEVERITY_RUBRIC = `Severity scale (0.0 to 1.0):
0.0-0.1  Praise or no issue at all.
0.2-0.3  Minor inconvenience (slightly late, small oversight); easily fixed.
0.4-0.5  Recurring or noticeable service problem (repeated lateness, poor work quality, rudeness).
0.6-0.7  Serious conduct problem (no-shows, dishonesty, disrespect toward family, payment disputes).
0.8-0.9  Safety or trust violation (neglect of a child/elder, unsafe behaviour, suspected theft).
1.0      Criminal or physically harmful conduct (assault, confirmed theft, abuse).`;

export const analysisSchema = z
  .object({
    sentiment: z.enum(SENTIMENTS),
    category: z.enum(CATEGORIES),
    severity: z.number().min(0).max(1),
    summary: z.string().trim().min(1).max(300),
  })
  .strict();

export type Analysis = z.infer<typeof analysisSchema>;
