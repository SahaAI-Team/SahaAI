import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Logger } from "../infra/logger.js";
import { silentLogger } from "../infra/logger.js";

interface Entry {
  mtimeMs: number;
  data: Record<string, any> | null;
  checkedAt: number;
}

/**
 * Loads exported model JSON files from MODELS_DIR and hot-reloads them when the file
 * changes (retrain -> copy the file in -> picked up within `recheckMs`, no restart).
 * A missing or broken file yields null and the caller falls back gracefully.
 */
export class ModelStore {
  private cache = new Map<string, Entry>();
  readonly dir: string;

  constructor(
    dir: string,
    private log: Logger = silentLogger,
    private recheckMs = 30_000,
  ) {
    this.dir = resolve(dir);
  }

  get<T = Record<string, any>>(name: string): T | null {
    const file = join(this.dir, `${name}.json`);
    const now = Date.now();
    const cached = this.cache.get(name);
    if (cached && now - cached.checkedAt < this.recheckMs) return cached.data as T | null;
    try {
      if (!existsSync(file)) {
        this.cache.set(name, { mtimeMs: 0, data: null, checkedAt: now });
        return null;
      }
      const mtimeMs = statSync(file).mtimeMs;
      if (cached && cached.mtimeMs === mtimeMs) {
        cached.checkedAt = now;
        return cached.data as T | null;
      }
      const data = JSON.parse(readFileSync(file, "utf8")) as Record<string, any>;
      this.cache.set(name, { mtimeMs, data, checkedAt: now });
      this.log.info("model loaded", { name, version: data.version, exportedAt: data.exported_at, trainedOn: data.trained_on });
      return data as T;
    } catch (err) {
      this.log.error("model failed to load; using fallback", { name, err: String(err) });
      this.cache.set(name, { mtimeMs: 0, data: null, checkedAt: now });
      return null;
    }
  }

  /** What's loaded, for GET /health. */
  info(names: string[]) {
    return Object.fromEntries(
      names.map((n) => {
        const m = this.get(n);
        return [n, m ? { version: m.version, exportedAt: m.exported_at, trainedOn: m.trained_on, metrics: m.metrics } : null];
      }),
    );
  }
}
