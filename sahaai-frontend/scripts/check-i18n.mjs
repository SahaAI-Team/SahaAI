/**
 * Fails (exit 1) if a translation is missing:
 *  - every key used in the code as t("…") must exist in en.js
 *  - hi.js and mr.js must have exactly the same keys as en.js, with non-empty values
 *  - {placeholders} must match between languages
 *   npm run check:i18n
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const src = fileURLToPath(new URL("../src", import.meta.url));
const load = async (l) => (await import(new URL(`../src/i18n/${l}.js`, import.meta.url))).default;
const [en, hi, mr] = await Promise.all(["en", "hi", "mr"].map(load));

const files = [];
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(jsx?|tsx?)$/.test(f) && !p.includes("/i18n/")) files.push(p);
  }
};
walk(src);

const used = new Set();
for (const f of files) {
  const code = readFileSync(f, "utf8");
  for (const m of code.matchAll(/\b(?:t|translate\([^,]+,)\s*\(?\s*"([a-z_0-9]+\.[a-z_0-9.]+)"/g)) used.add(m[1]);
  for (const m of code.matchAll(/(?:label|title|hint): "([a-z_]+\.[a-z_0-9.]+)"/g)) used.add(m[1]);
  for (const m of code.matchAll(/"((?:chat|detail|attendance)\.[a-z_0-9.]+)"/g)) used.add(m[1]);
}
// key families built at runtime, e.g. t(`service.${type}`)
const families = {
  service: ["maid", "cook", "babysitter", "caregiver", "driver"],
  status: ["pending", "accepted", "rejected", "completed", "cancelled", "open", "reviewing", "resolved"],
  schedule: ["one_time", "recurring", "hourly"],
  freq: ["daily", "weekly", "monthly"],
  slot: ["morning", "afternoon", "evening", "night", "custom"],
  day: ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"],
  role: ["household", "worker", "admin"],
  priority: ["urgent", "high", "medium", "low"],
  category: ["punctuality", "work_quality", "behavior_conduct", "safety_security", "theft_or_misconduct", "payment_dispute", "communication", "other"],
  reason: ["matches_your_needs", "in_your_city", "fits_your_budget", "highly_rated", "reliable", "similar_to_ones_you_liked", "liked_by_similar_households", "booked_before", "popular", "new_on_sahaai"],
};
for (const [p, ks] of Object.entries(families)) ks.forEach((k) => used.add(`${p}.${k}`));
// salary & payments: keys built as t(`pay.terms_${type}`) etc.
const underscoreFamilies = {
  "pay.type_": ["hourly", "per_visit", "monthly"],
  "pay.rate_label_": ["hourly", "per_visit", "monthly"],
  "pay.explain_": ["hourly", "per_visit", "monthly"],
  "pay.terms_": ["hourly", "per_visit", "monthly"],
  "pay.status_": ["created", "paid", "failed", "refunded"],
  "salary.state_": ["present", "absent", "paid_leave", "unmarked", "awaiting_owner", "upcoming", "off"],
};
for (const [p, ks] of Object.entries(underscoreFamilies)) ks.forEach((k) => used.add(`${p}${k}`));
[1, 2, 3, 4, 5].forEach((n) => used.add(`review.hint${n}`));
[1, 2, 3].forEach((n) => ["title", "body"].forEach((x) => (used.add(`landing.step${n}_${x}`), used.add(`landing.trust${n}_${x}`))));
used.add("lang.spoken");
used.add("lang.continue");

const errors = [];
for (const k of used) if (!(k in en)) errors.push(`en: missing "${k}" (used in code)`);
const vars = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
for (const [name, dict] of Object.entries({ hi, mr })) {
  for (const k of Object.keys(en)) {
    if (!(k in dict)) errors.push(`${name}: missing "${k}"`);
    else if (!String(dict[k]).trim()) errors.push(`${name}: empty "${k}"`);
    else if (vars(dict[k]) !== vars(en[k])) errors.push(`${name}: placeholders differ in "${k}" (${vars(en[k])} vs ${vars(dict[k])})`);
  }
  for (const k of Object.keys(dict)) if (!(k in en)) errors.push(`${name}: extra key "${k}"`);
}
const unused = Object.keys(en).filter((k) => !used.has(k));
if (errors.length) {
  console.error(errors.join("\n"));
  console.error(`\n${errors.length} i18n problem(s)`);
  process.exit(1);
}
console.log(`i18n ok: ${Object.keys(en).length} keys in en/hi/mr, ${used.size} used in code${unused.length ? `, unused: ${unused.join(", ")}` : ""}`);
