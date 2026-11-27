/**
 * Real-time updates for salary/attendance/payments, pushed to the browser with Server-Sent Events.
 *
 *   GET /api/v1/live   (logged in) -> text/event-stream
 *     event: salary   data: {"bookingId":"…","month":"2026-11","reason":"attendance"}
 *
 * The client refetches the salary when it gets an event (and also polls every 30 s, so nothing is
 * missed if a connection drops). Events are delivered by an in-process bus, which is instant when
 * the API runs as one process. Behind the load balancer with several API replicas, set
 * LIVE_CHANGE_STREAMS=true on a MongoDB replica set (Atlas, including M0) so every replica also
 * learns about changes made on the others via MongoDB change streams.
 */
import { EventEmitter } from "node:events";
import mongoose from "mongoose";

const bus = new EventEmitter();
bus.setMaxListeners(0);

const recent = new Map(); // de-duplicates local publish + change-stream echo of the same change
const DEDUPE_MS = 3000;

/** Notify both parties of a booking that its salary changed. */
export const publishSalaryChange = ({ bookingId, householdId, workerId, month, reason }) => {
  const key = `${bookingId}|${month}|${reason}`;
  const now = Date.now();
  if (recent.has(key) && now - recent.get(key) < DEDUPE_MS) return;
  recent.set(key, now);
  if (recent.size > 5000) for (const [k, t] of recent) if (now - t > DEDUPE_MS) recent.delete(k);
  const payload = { bookingId: String(bookingId), month, reason, at: new Date().toISOString() };
  for (const uid of [householdId, workerId]) if (uid) bus.emit(`user:${String(uid)}`, payload);
};

let liveClients = 0;
export const liveClientCount = () => liveClients;

/** Express handler for GET /api/v1/live (after verifyJWT). */
export const liveStream = (req, res) => {
  res.status(200).set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no", // nginx: don't buffer
  });
  res.flushHeaders?.();
  res.write(`retry: 5000\nevent: ready\ndata: {"ok":true}\n\n`);

  const channel = `user:${req.user.id}`;
  const onEvent = (payload) => res.write(`event: salary\ndata: ${JSON.stringify(payload)}\n\n`);
  bus.on(channel, onEvent);
  liveClients++;
  const ping = setInterval(() => res.write(`: ping\n\n`), 25_000);

  req.on("close", () => {
    clearInterval(ping);
    bus.off(channel, onEvent);
    liveClients--;
  });
};

/**
 * Optional (LIVE_CHANGE_STREAMS=true): watch attendance and payment changes in MongoDB so that
 * replicas forward changes made elsewhere. Needs a replica set; silently disabled otherwise.
 */
export const startChangeStreams = async (log = console) => {
  if (process.env.LIVE_CHANGE_STREAMS !== "true") return;
  const { Attendance } = await import("../models/attendance-model.js");
  const { Payment } = await import("../models/payment-model.js");
  const watch = (Model, reason, toEvent) => {
    try {
      const stream = Model.watch([], { fullDocument: "updateLookup" });
      stream.on("change", (ch) => {
        const doc = ch.fullDocument;
        if (doc) publishSalaryChange({ ...toEvent(doc), reason });
      });
      stream.on("error", (err) => {
        log.warn?.(`⚠️  live change stream (${reason}) stopped: ${err.message}`);
        stream.close().catch(() => {});
      });
      log.log?.(`✅ live updates: watching ${reason} changes (MongoDB change stream)`);
    } catch (err) {
      log.warn?.(`⚠️  live change streams unavailable (${err.message}); using in-process events only`);
    }
  };
  const ids = (d) => ({ bookingId: d.booking_id, householdId: d.household_id, workerId: d.worker_id });
  watch(Attendance, "attendance", (d) => ({ ...ids(d), month: String(d.date).slice(0, 7) }));
  watch(Payment, "payment", (d) => ({ ...ids(d), month: d.month }));
};

export const isMongoReady = () => mongoose.connection.readyState === 1;
