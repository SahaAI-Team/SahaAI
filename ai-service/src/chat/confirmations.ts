import { randomBytes } from "node:crypto";
import type { KV } from "../infra/kv.js";

/**
 * Booking needs the user's explicit "yes" (important for voice, where names and times get misheard).
 *
 *   turn N    preview_booking(details) → the server saves the exact booking as "pending"
 *             and the assistant reads the summary back: "…shall I confirm?"
 *   turn N+1  the user says yes → create_booking() takes NO details: it books the pending
 *             booking, but only if it was saved in an EARLIER turn and hasn't been used.
 *
 * So the model can't book in the same breath as it proposes, can't change the details after
 * the user agreed (they'd have to be previewed again), and can't book twice from one "yes".
 * It also doesn't need to remember ids across turns (chat history keeps only the text).
 * Pending bookings live in the shared KV (Redis) for 30 minutes.
 */

const TTL_SECONDS = 30 * 60;
const KEEP = 10;

export type PendingBooking = Record<string, unknown>;

/** What is waiting for a yes: a booking, a salary payment from the wallet, or a worker's withdrawal. */
export type PendingKind = "booking" | "wallet_payment" | "withdraw";

type Entry = { id: string; turn: string; at: number; args: PendingBooking; kind?: PendingKind } | { used: string };

export type Claim =
  | { ok: true; id: string; args: PendingBooking; kind: PendingKind }
  | { ok: false; reason: "missing" | "same_turn" | "expired" };

export class BookingConfirmations {
  constructor(
    private readonly kv: KV,
    private readonly userId: string,
    private readonly ttlSeconds = TTL_SECONDS,
  ) {}

  private get key() {
    return `bookconfirm:${this.userId}`;
  }

  private async entries(): Promise<Entry[]> {
    const raw = await this.kv.lrange(this.key, 0, -1);
    return raw.flatMap((r) => {
      try {
        return [JSON.parse(r) as Entry];
      } catch {
        return [];
      }
    });
  }

  private async push(e: Entry) {
    await this.kv.rpush(this.key, JSON.stringify(e));
    await this.kv.ltrim(this.key, -KEEP, -1);
    await this.kv.expire(this.key, this.ttlSeconds);
  }

  /** Saves a previewed booking; a newer preview replaces older ones. */
  async save(args: PendingBooking, turn: string, now = Date.now(), kind: PendingKind = "booking"): Promise<string> {
    const id = `${kind === "booking" ? "bk" : "pa"}-${randomBytes(4).toString("hex")}`;
    await this.push({ id, turn, at: now, args, kind });
    return id;
  }

  /** The latest previewed booking, if the user has had a turn to answer it. */
  async latest(turn: string, now = Date.now(), kinds: PendingKind[] = ["booking"]): Promise<Claim> {
    const all = await this.entries();
    const used = new Set(all.flatMap((e) => ("used" in e ? [e.used] : [])));
    const pending = all.filter(
      (e): e is Extract<Entry, { id: string }> => "id" in e && kinds.includes(e.kind ?? "booking"),
    );
    const last = pending.at(-1);
    if (!last || used.has(last.id)) return { ok: false, reason: "missing" };
    if (now - last.at > this.ttlSeconds * 1000) return { ok: false, reason: "expired" };
    if (last.turn === turn) return { ok: false, reason: "same_turn" };
    return { ok: true, id: last.id, args: last.args, kind: last.kind ?? "booking" };
  }

  async markUsed(id: string) {
    await this.push({ used: id });
  }
}
