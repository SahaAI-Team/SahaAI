export interface LedgerEntry {
  tool: string;
  mutating: boolean;
  ok: boolean;
  detail: string;
}

// Includes the "handled it" verbs a model uses when it has NO tool for something:
// "I've forwarded / logged / filed / escalated your complaint" (a real false claim we saw).
const ACTION =
  "(?:booked|confirmed|cancell?ed|paid|submitted|marked|created|scheduled|recorded|completed|processed|placed|approved|rejected|requested|filed|forwarded|logged|registered|raised|escalated|reported|lodged|sent|withdrawn|transferred|notified|passed\\s+on)";

/**
 * Claims that THIS action just happened for THIS user: first person ("I've booked"),
 * the user's own thing ("your booking is confirmed"), "it/this has been ...", "now ...",
 * "successfully". Generic, policy-style sentences ("a booking is confirmed once the
 * worker accepts", "attendance is recorded by the owner") are NOT claims — those are
 * exactly what knowledge (RAG) answers look like, and they must not be rewritten.
 */
const SUCCESS_CLAIM = new RegExp(
  [
    `\\bi(?:'ve|\\s+have|\\s+just|'ll\\s+have)?\\s+(?:\\w+\\s+){0,2}${ACTION}\\b`,
    `\\byour\\s+(?:\\w+\\s+){0,2}(?:is|are|was|were|has|have)\\s+(?:now\\s+)?(?:been\\s+)?(?:successfully\\s+)?${ACTION}\\b`,
    // "Your booking for Sunita Devi (maid) tomorrow morning is confirmed": details between subject and verb
    `\\byour\\s+(?:booking|payment|complaint|request|review|withdrawal)\\b[^.!?|]{0,90}?\\b(?:is|are|was|has\\s+been)\\s+(?:now\\s+)?(?:successfully\\s+)?${ACTION}\\b`,
    `\\b(?:it|this|that)\\s+(?:is|was|has\\s+been)\\s+(?:now\\s+)?(?:successfully\\s+)?${ACTION}\\b`,
    `\\b(?:is|are|was|were|has\\s+been|have\\s+been)\\s+now\\s+${ACTION}\\b`,
    `\\bsuccessfully\\b`,
    `\\ball set\\b`,
  ].join("|"),
  "i",
);

/**
 * The same check in Hindi, Marathi and Hinglish. These match PERFECTIVE forms ("कर दी",
 * "हो गई", "झाली", "kar diya") — what just happened — not the habitual forms knowledge
 * answers use ("बुकिंग पक्की हो जाती है", "बुकिंग निश्चित होते"), so FAQ answers pass.
 */
const DONE_HI = String.raw`(?:कर\s?(?:दी|दिया|दिए)|हो\s?(?:गई|गया|गए|चुकी|चुका)|लगा\s?दी|भेज\s?(?:दी|दिया)|दर्ज\s?कर\s?दी)`;
const DONE_MR = String.raw`(?:केले|केली|केलं|झाले|झाली|झालं|पाठवली|पाठवले|लावली|नोंदवली)`;
/** Not followed by a passive/habitual auxiliary ("केले जाते", "कर दी जाती है" = how it works). */
const NOT_HABITUAL = String.raw`(?!\s*जा)`;
const INDIC_CLAIM = new RegExp(
  [
    // Hindi: "<thing> … <perfective verb>", "मैंने … <perfective verb>"
    String.raw`(?:बुक|बुकिंग|भुगतान|पेमेंट|हाज़िरी|हाजिरी|अटेंडेंस|रिव्यू|रिक्वेस्ट|शिकायत|कंप्लेंट)[^।.!?|]{0,25}?${DONE_HI}${NOT_HABITUAL}`,
    String.raw`मैंने[^।.!?|]{0,30}?${DONE_HI}${NOT_HABITUAL}`,
    "सफलतापूर्वक",
    // Marathi
    String.raw`(?:बुक|बुकिंग|पेमेंट|हजेरी|अटेंडन्स|विनंती|रिव्ह्यू|तक्रार)[^।.!?|]{0,25}?${DONE_MR}${NOT_HABITUAL}`,
    String.raw`(?:^|\s)मी\s[^।.!?|]{0,30}?${DONE_MR}${NOT_HABITUAL}`,
    "यशस्वीरित्या|यशस्वीपणे",
    // Hinglish (Latin script)
    String.raw`\b(?:book|booking|payment|attendance|review|request|complaint|shikayat)\b[^.!?|]{0,25}?\b(?:kar\s?(?:di|diya|diye)|ho\s?(?:gayi|gaya|gai)|laga\s?di|bhej\s?(?:di|diya))\b`,
  ].join("|"),
  "iu",
);
/** First-person Indic claims, which count even inside tables/lists. */
const INDIC_FIRST_PERSON = new RegExp(String.raw`मैंने|(?:^|\s)मी\s|\bmaine\b`, "iu");

/** Conditional / explanatory sentences describe how things work, not what just happened. */
const GENERIC_SENTENCE = /\b(?:once|after|when|whenever|if|until|before|as soon as|can|could|will|would|should|must|only|cannot|can't|won't)\b/i;

const sentences = (text: string) => text.split(/(?<=[.!?।])\s+|\n+/).filter((s) => s.trim());

/** First-person claims ("I've booked…") are never descriptive, whatever the formatting. */
const FIRST_PERSON_CLAIM = new RegExp(`\\bi(?:'ve|\\s+have|\\s+just|'ll\\s+have)?\\s+(?:\\w+\\s+){0,2}${ACTION}\\b`, "i");

/**
 * Markdown table rows and list items. In an answer built from retrieved help docs these
 * describe how statuses work ("| Accepted | Your booking is confirmed |",
 * "2. The worker accepts → your booking is confirmed"), not something that just happened.
 */
const STRUCTURED_LINE = /^\s*(?:\||[-*•]\s|\d+[.)]\s)/;

const isClaim = (s: string) =>
  INDIC_CLAIM.test(s) ||
  (SUCCESS_CLAIM.test(s) &&
  (!GENERIC_SENTENCE.test(s) || /^\W*(?:done|great|ok(?:ay)?|sure)\b/i.test(s) || /\bi(?:'ve|\s+have|\s+just)\b/i.test(s)));

/**
 * True if any sentence asserts that an action was carried out.
 * `knowledgeAnswer`: the reply was grounded in search_knowledge and no action was attempted,
 * so table rows / list items are treated as explanation (first-person claims still count).
 */
export const claimsSuccess = (text: string, o: { knowledgeAnswer?: boolean } = {}): boolean => {
  if (!o.knowledgeAnswer) return sentences(text).some(isClaim);
  return text
    .split(/\n+/)
    .some((line) =>
      STRUCTURED_LINE.test(line)
        ? FIRST_PERSON_CLAIM.test(line) || (INDIC_FIRST_PERSON.test(line) && INDIC_CLAIM.test(line))
        : sentences(line).some(isClaim),
    );
};

export const NO_ACTION_MESSAGE =
  "I wasn't able to complete that action, so nothing has been changed. Please try again or use the app directly.";

/**
 * A reply may only claim an action succeeded if a mutating tool call in this turn
 * actually returned success. Otherwise the reply is replaced wholesale (this covers
 * both failed calls and a model that claims success without calling anything).
 * Failed mutating calls are always disclosed, whatever the model wrote.
 *
 * Regex-based, so it is a backstop, not proof: tool results are also shown to the
 * model explicitly and mutating outcomes are appended by the server.
 */
export const enforceActionClaims = (text: string, ledger: LedgerEntry[]): string => {
  const mutating = ledger.filter((e) => e.mutating);
  const succeeded = mutating.some((e) => e.ok);
  const failed = mutating.filter((e) => !e.ok);

  const knowledgeAnswer = mutating.length === 0 && ledger.some((e) => e.tool === "search_knowledge" && e.ok);

  let out = text;
  if (!succeeded && claimsSuccess(out, { knowledgeAnswer })) out = NO_ACTION_MESSAGE;
  if (failed.length) {
    const names = failed.map((f) => `"${f.tool.replace(/_/g, " ")}" (${f.detail})`).join(", ");
    out += `\n\nNote: I couldn't complete ${names}. No change was made.`;
  }
  return out;
};
