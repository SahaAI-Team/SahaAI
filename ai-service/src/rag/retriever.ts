import { z } from "zod";
import type { Embedder } from "../infra/embedder.js";
import { reciprocalRankFusion } from "./bm25.js";
import { rerank } from "./rerank.js";

export const SERVICE_TYPES = ["maid", "cook", "babysitter", "caregiver", "driver"] as const;

export const retrieveRequestSchema = z.object({
  target: z.enum(["workers", "knowledge"]).default("workers"),
  query: z.string().trim().min(1).max(1000),
  k: z.number().int().min(1).max(20).default(5),
  /** Preferred language for knowledge docs (the same doc in another language is replaced by this one). */
  lang: z.enum(["en", "hi", "mr"]).optional(),
  filters: z
    .object({
      serviceType: z.enum(SERVICE_TYPES).optional(),
      city: z.string().trim().min(1).max(80).optional(),
      availability: z
        .object({
          day: z.enum(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]),
          slot: z.string().trim().min(1).max(30).optional(),
        })
        .optional(),
    })
    .default({}),
});
export type RetrieveRequest = z.infer<typeof retrieveRequestSchema>;

export interface WorkerHit {
  id: string;
  userId: string;
  serviceType: string;
  skills: string[];
  bio: string | null;
  city: string | null;
  area: string | null;
  hourlyRate: number | null;
  experienceYears: number;
  availability: unknown;
  reliabilityScore: number;
  avgRating: number;
  fullName?: string | null;
  isVerified?: boolean;
  updatedAt: Date;
  similarity: number;
}
export interface KnowledgeHit {
  id: string;
  key?: string; // shared by the translations of one built-in doc
  lang?: string;
  title: string;
  content: string;
  updatedAt: Date;
  similarity: number;
}

export interface VectorStore {
  /** `city` is a hint: stores may pre-filter on it (contains, case-insensitive); the retriever re-checks. */
  searchWorkers(vector: number[], o: { serviceType?: string; city?: string; limit: number }): Promise<WorkerHit[]>;
  searchKnowledge(vector: number[], o: { limit: number }): Promise<KnowledgeHit[]>;
}

/** Keyword (BM25) search over the same collections; `similarity` is the 0..1 normalised score. */
export interface LexicalSearch {
  searchWorkers(query: string, o: { serviceType?: string; limit: number }): Promise<WorkerHit[]>;
  searchKnowledge(query: string, o: { limit: number }): Promise<KnowledgeHit[]>;
}

export type RagMode = "hybrid" | "vector" | "lexical";

/**
 * Fuses ranked lists with RRF and returns one item per id, `similarity` = fused score (0..1).
 * The item itself is taken from whichever list had it (identical data either way).
 */
export const fuseHits = <T extends { id: string; similarity: number }>(lists: T[][], k = 60): T[] => {
  const byId = new Map<string, T>();
  for (const l of lists) for (const h of l) if (!byId.has(h.id)) byId.set(h.id, h);
  return reciprocalRankFusion(lists.map((l) => ({ ids: l.map((h) => h.id) })), k).map(({ id, score }) => ({
    ...byId.get(id)!,
    similarity: score,
  }));
};

/**
 * Built-in docs exist once per language. Keep one per key: the user's language if it was
 * retrieved, otherwise the best-ranked translation. Hand-added docs (no key) pass through.
 */
export const preferLanguage = (hits: KnowledgeHit[], lang?: string): KnowledgeHit[] => {
  const slotOfKey = new Map<string, number>(); // key -> index in `out`
  const out: KnowledgeHit[] = [];
  for (const h of hits) {
    if (!h.key) {
      out.push(h);
      continue;
    }
    const i = slotOfKey.get(h.key);
    if (i === undefined) {
      slotOfKey.set(h.key, out.length);
      out.push(h);
    } else if (lang && h.lang === lang && out[i]!.lang !== lang) {
      // swap in the user's language, keeping the rank the doc first earned
      out[i] = { ...h, similarity: Math.max(h.similarity, out[i]!.similarity) };
    }
  }
  return out;
};

/**
 * Availability is stored as free-form JSON on the profile, so it cannot be an Atlas
 * pre-filter. Accepted shapes per day: `true`, or a list of slots (e.g. ["morning"]).
 * (The retriever keeps workers with no availability data at all; see hasNoAvailability.)
 */
export const matchesAvailability = (
  availability: unknown,
  want: { day: string; slot?: string | undefined },
): boolean => {
  if (!availability || typeof availability !== "object") return false;
  const entry = (availability as Record<string, unknown>)[want.day];
  if (entry === true) return true;
  if (Array.isArray(entry)) {
    if (!want.slot) return entry.length > 0;
    return entry.map((s) => String(s).toLowerCase()).includes(want.slot.toLowerCase());
  }
  return false;
};

/** True when a worker never filled in availability (the signup/profile UI doesn't ask for it). */
export const hasNoAvailability = (availability: unknown): boolean =>
  !availability ||
  typeof availability !== "object" ||
  Object.values(availability as Record<string, unknown>).every(
    (v) => v == null || v === false || (Array.isArray(v) && v.length === 0),
  );

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** "pune" matches "Pune", "Pune, Maharashtra" and "Pune City"; the main API search is also a contains match. */
export const matchesCity = (workerCity: string | null | undefined, want: string): boolean => {
  const have = norm(workerCity ?? "");
  const w = norm(want);
  return !!have && !!w && (have.includes(w) || w.includes(have));
};

/** Over-fetch factor: city/availability are post-filters, so pull extra before filtering. */
export const OVERFETCH = 10;

export class Retriever {
  constructor(
    private embedder: Embedder,
    private store: VectorStore,
    private now: () => Date = () => new Date(),
    private opts: { lexical?: LexicalSearch; mode?: RagMode; onVectorError?: (err: unknown) => void } = {},
  ) {}

  get mode(): RagMode {
    if (!this.opts.lexical) return "vector";
    return this.opts.mode ?? "hybrid";
  }

  /**
   * Runs the vector and/or keyword search for one query. If the embedding model can't be
   * used (e.g. it failed to download), hybrid mode degrades to keyword-only instead of failing.
   */
  private async search<T extends { id: string; similarity: number }>(
    query: string,
    vectorSearch: (v: number[]) => Promise<T[]>,
    lexicalSearch: ((q: string) => Promise<T[]>) | undefined,
  ): Promise<T[]> {
    const mode = this.mode;
    if (mode === "lexical" && lexicalSearch) return lexicalSearch(query);
    const vectorHits = (async () => vectorSearch(await this.embedder.embed(query)))();
    if (mode === "vector" || !lexicalSearch) return vectorHits;
    const [v, l] = await Promise.allSettled([vectorHits, lexicalSearch(query)]);
    if (v.status === "rejected") {
      this.opts.onVectorError?.(v.reason);
      if (l.status === "fulfilled") return l.value;
      throw v.reason;
    }
    return l.status === "fulfilled" ? fuseHits([v.value, l.value]) : v.value;
  }

  async retrieveWorkers(req: RetrieveRequest) {
    const { serviceType, city, availability } = req.filters;
    const limit = Math.max(req.k * OVERFETCH, 50);
    const lexical = this.opts.lexical;
    const hits = await this.search(
      req.query,
      (vector) =>
        this.store.searchWorkers(vector, {
          ...(serviceType ? { serviceType } : {}),
          ...(city ? { city } : {}),
          limit,
        }),
      lexical
        ? (q) => lexical.searchWorkers(`${q} ${city ?? ""}`, { ...(serviceType ? { serviceType } : {}), limit })
        : undefined,
    );
    const eligible = hits.filter((h) => {
      if (serviceType && h.serviceType !== serviceType) return false;
      if (city && !matchesCity(h.city, city)) return false;
      // Workers who never set availability are kept (unknown != unavailable); only a
      // schedule that rules the day/slot out excludes someone.
      if (availability && !hasNoAvailability(h.availability) && !matchesAvailability(h.availability, availability))
        return false;
      return true;
    });
    return rerank(eligible, req.k, this.now());
  }

  async retrieveKnowledge(req: RetrieveRequest) {
    // Each doc exists in 3 languages, so fetch enough to still have k distinct docs after dedupe.
    const limit = Math.max(req.k * 3, 10) * 3;
    const lexical = this.opts.lexical;
    const hits = await this.search(
      req.query,
      (vector) => this.store.searchKnowledge(vector, { limit }),
      lexical ? (q) => lexical.searchKnowledge(q, { limit }) : undefined,
    );
    return rerank(preferLanguage(hits, req.lang), req.k, this.now());
  }

  retrieve(req: RetrieveRequest) {
    return req.target === "workers" ? this.retrieveWorkers(req) : this.retrieveKnowledge(req);
  }
}
