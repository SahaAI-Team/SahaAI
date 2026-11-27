/**
 * BM25 (Okapi) keyword search, written from scratch so it runs everywhere for free
 * (no Atlas Search / Elasticsearch needed). Works for English, Hindi, Marathi and
 * romanised Hinglish: tokens are Unicode letters/marks/digits, so Devanagari words
 * (including their vowel signs) stay intact.
 *
 *   score(q, d) = Σ_t  idf(t) · tf(t,d)·(k1+1) / (tf(t,d) + k1·(1 − b + b·|d|/avgdl))
 *   idf(t)      = ln(1 + (N − df(t) + 0.5) / (df(t) + 0.5))
 */

const STOPWORDS = new Set(
  [
    // English
    "a an and are as at be but by can do does for from has have how i if in is it its me my of on or our",
    "so that the their them then there they this to was we what when where which who why will with you your",
    "am been did get got into just not no off out over should than too very would could also any",
    // Hindi
    "का के की को है हैं था थे थी में से पर और या भी तो ही यह वह ये वो एक कि क्या कैसे कब कहाँ कहां मैं",
    "मेरा मेरी मेरे मुझे हम आप आपका आपकी आपके अपना अपनी अपने जो नहीं हो होता होती होते कर करना करें",
    // Marathi
    "आणि किंवा आहे आहेत होता होती होते ते ती तो हे ही हा या की काय कसे कसा कशी केव्हा कुठे मी माझा",
    "माझी माझे मला आम्ही तुम्ही तुमचा तुमची तुमचे आपण जे नाही करा करणे च ला ना चा ची चे",
    // romanised Hinglish
    "hai hain ka ke ki ko se mein me aur ya bhi kya kaise kab kahan mera meri mujhe aap ap kar karo nahi",
  ]
    .join(" ")
    .split(/\s+/),
);

/** Light English stemmer: enough to match "bookings"/"booking"/"booked", "cleaning"/"clean". */
const stemEnglish = (w: string) => {
  if (!/^[a-z]+$/.test(w) || w.length <= 4) return w;
  if (w.endsWith("ies") && w.length > 5) return `${w.slice(0, -3)}y`;
  for (const suf of ["ing", "ed", "es", "s"]) {
    if (w.endsWith(suf) && w.length - suf.length >= 4) return w.slice(0, -suf.length);
  }
  return w;
};

export const tokenize = (text: string): string[] =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .split(" ")
    .filter((t) => t && !STOPWORDS.has(t))
    .map(stemEnglish);

export interface Bm25Hit<T> {
  id: string;
  score: number;
  item: T;
}

export class Bm25Index<T> {
  private docs = new Map<string, { item: T; tf: Map<string, number>; len: number }>();
  private df = new Map<string, number>();
  private totalLen = 0;

  constructor(
    private readonly k1 = 1.2,
    private readonly b = 0.75,
  ) {}

  get size() {
    return this.docs.size;
  }

  add(id: string, text: string, item: T) {
    if (this.docs.has(id)) this.remove(id);
    const tokens = tokenize(text);
    const tf = new Map<string, number>();
    for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
    for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
    this.docs.set(id, { item, tf, len: tokens.length });
    this.totalLen += tokens.length;
  }

  remove(id: string) {
    const d = this.docs.get(id);
    if (!d) return;
    for (const t of d.tf.keys()) {
      const n = (this.df.get(t) ?? 1) - 1;
      if (n <= 0) this.df.delete(t);
      else this.df.set(t, n);
    }
    this.totalLen -= d.len;
    this.docs.delete(id);
  }

  idf(term: string) {
    const n = this.docs.size;
    const df = this.df.get(term) ?? 0;
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  }

  search(query: string, limit: number, filter?: (item: T) => boolean): Bm25Hit<T>[] {
    const terms = [...new Set(tokenize(query))].filter((t) => this.df.has(t));
    if (!terms.length || !this.docs.size) return [];
    const avgdl = this.totalLen / this.docs.size || 1;
    const idf = new Map(terms.map((t) => [t, this.idf(t)]));
    const hits: Bm25Hit<T>[] = [];
    for (const [id, d] of this.docs) {
      if (filter && !filter(d.item)) continue;
      let score = 0;
      for (const t of terms) {
        const f = d.tf.get(t);
        if (!f) continue;
        score += (idf.get(t)! * f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + (this.b * d.len) / avgdl));
      }
      if (score > 0) hits.push({ id, score, item: d.item });
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, limit);
  }
}

/**
 * Reciprocal Rank Fusion: combines ranked lists without having to calibrate their
 * scores against each other (BM25 is unbounded, cosine is 0..1).
 *   rrf(d) = Σ_lists  weight / (k + rank(d))
 * Returns ids with the fused score normalised to 0..1 (1 = ranked first everywhere).
 */
export const reciprocalRankFusion = (
  lists: { ids: string[]; weight?: number }[],
  k = 60,
): { id: string; score: number }[] => {
  const scores = new Map<string, number>();
  let best = 0;
  for (const { ids, weight = 1 } of lists) {
    best += weight / (k + 1);
    ids.forEach((id, i) => scores.set(id, (scores.get(id) ?? 0) + weight / (k + i + 1)));
  }
  return [...scores.entries()]
    .map(([id, s]) => ({ id, score: best ? s / best : 0 }))
    .sort((a, b) => b.score - a.score);
};
