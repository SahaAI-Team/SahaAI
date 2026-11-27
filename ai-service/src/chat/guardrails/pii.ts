// Order matters: most specific patterns first so they are not eaten by the phone rule.
const RULES: [RegExp, string][] = [
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[EMAIL]"],
  [/\b[\w.-]{2,}@(?:upi|ybl|paytm|okaxis|oksbi|okhdfcbank|okicici|apl)\b/gi, "[UPI]"],
  [/\b(?:\d[ -]?){13,19}\b/g, "[CARD]"],
  [/\b\d{4}[ -]\d{4}[ -]\d{4}\b/g, "[AADHAAR]"],
  [/\b[A-Z]{5}\d{4}[A-Z]\b/g, "[PAN]"],
  [/(?:\+?\d{1,3}[\s-]?)?(?:\(\d{2,4}\)[\s-]?)?\d{3,5}[\s-]?\d{3,5}(?:[\s-]?\d{2,4})?/g, "[PHONE]"],
];

const enoughDigitsForPhone = (s: string) => s.replace(/\D/g, "").length >= 8;

/** Masks emails, UPI ids, card/Aadhaar/PAN numbers and phone numbers. */
export const maskPii = (text: string): string => {
  let out = text;
  for (const [re, label] of RULES) {
    out = out.replace(re, (m) => (label === "[PHONE]" && !enoughDigitsForPhone(m) ? m : label));
  }
  return out;
};
