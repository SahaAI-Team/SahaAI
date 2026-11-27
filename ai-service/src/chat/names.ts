/**
 * Matching a spoken / typed worker name to the names stored in the database (Latin letters).
 * Users say names in any script: "सुनीता देवी", "Suneeta", or with Marathi/Hindi case endings
 * like "सुनीता देवींना" / "Sunita Devi ko". So:
 *   1. Devanagari → Latin (simple phonetic transliteration, good enough for Indian names)
 *   2. normalise spellings (ee→i, oo→u, w→v, double letters…)
 *   3. compare word by word, allowing a prefix (case endings) or one typo
 */

const CONSONANTS: Record<string, string> = {
  क: "k", ख: "kh", ग: "g", घ: "gh", ङ: "n", च: "ch", छ: "chh", ज: "j", झ: "jh", ञ: "n",
  ट: "t", ठ: "th", ड: "d", ढ: "dh", ण: "n", त: "t", थ: "th", द: "d", ध: "dh", न: "n",
  प: "p", फ: "ph", ब: "b", भ: "bh", म: "m", य: "y", र: "r", ल: "l", ळ: "l", व: "v",
  श: "sh", ष: "sh", स: "s", ह: "h", क़: "k", ख़: "kh", ग़: "g", ज़: "z", ड़: "d", ढ़: "dh", फ़: "f",
};
const VOWEL_SIGNS: Record<string, string> = {
  "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "ृ": "ri", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॅ": "e", "ॉ": "o",
};
const VOWELS: Record<string, string> = {
  अ: "a", आ: "a", इ: "i", ई: "i", उ: "u", ऊ: "u", ऋ: "ri", ए: "e", ऐ: "ai", ओ: "o", औ: "au", ऑ: "o",
};
const VIRAMA = "्";
const NASAL = new Set(["ं", "ँ"]);

/** "सुनीता देवी" → "sunita devi". Latin text passes through unchanged. */
export function devanagariToLatin(text: string): string {
  let out = "";
  const chars = [...text.normalize("NFC")];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    const next = chars[i + 1];
    if (CONSONANTS[c] !== undefined) {
      out += CONSONANTS[c];
      if (next === VIRAMA) {
        i++; // no inherent vowel
      } else if (next !== undefined && VOWEL_SIGNS[next] !== undefined) {
        out += VOWEL_SIGNS[next];
        i++;
      } else {
        // inherent "a", dropped at the end of a word ("राम" → "ram")
        const endOfWord = next === undefined || !/[ऀ-ॿ]/.test(next);
        if (!endOfWord) out += "a";
      }
    } else if (VOWELS[c] !== undefined) out += VOWELS[c];
    else if (NASAL.has(c)) out += "n";
    else if (c === "ः") out += "h";
    else if (c === "़" || c === VIRAMA) continue;
    else out += c;
  }
  return out;
}

/** Spelling-insensitive form of a Latin name: "Suneeta" ≈ "Sunita", "Laxmi" ≈ "Lakshmi". */
export const normaliseName = (s: string) =>
  devanagariToLatin(s)
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .replace(/ksh|x/g, "ksh")
    .replace(/ee|ii/g, "i")
    .replace(/oo|uu/g, "u")
    .replace(/w/g, "v")
    .replace(/sh/g, "s")
    .replace(/th/g, "t")
    .replace(/dh/g, "d")
    .replace(/([a-z])\1+/g, "$1")
    .replace(/a(\s|$)/g, "$1") // final "a" is often dropped in speech: "Sunita" vs "Sunit"
    .replace(/\s+/g, " ")
    .trim();

const STOP = new Set(["ko", "ki", "ka", "ke", "ne", "se", "la", "na", "ji", "tai", "bai", "di", "didi", "mavsi", "kaku", "book", "karo", "kar", "do"]);

const within1 = (a: string, b: string) => {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
};

const wordMatches = (said: string, stored: string) =>
  said === stored ||
  (stored.length >= 3 && said.startsWith(stored)) || // case endings: "devinna" ⊃ "devi"
  (said.length >= 4 && stored.startsWith(said)) || // first part only: "sunit" ⊂ "sunita"
  (stored.length >= 4 && within1(said, stored));

/**
 * 0..1: how well what the user said matches a stored worker name.
 * The first name must match; each further matching word adds to the score.
 */
export function nameScore(said: string, storedName: string): number {
  const s = normaliseName(said).split(" ").filter((w) => w && !STOP.has(w));
  const n = normaliseName(storedName).split(" ").filter(Boolean);
  if (!s.length || !n.length) return 0;
  if (!s.some((w) => wordMatches(w, n[0]!))) return 0;
  const matched = n.filter((nw) => s.some((w) => wordMatches(w, nw))).length;
  return matched / n.length;
}
