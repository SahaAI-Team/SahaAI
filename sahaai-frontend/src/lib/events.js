import { api } from "./api";

/**
 * Implicit feedback for the learned feed: which worker cards were shown (impressions) and
 * opened (clicks). Batched and fire-and-forget — logging must never slow the UI down.
 * Bookings, completions and reviews are logged by the server itself.
 */
let queue = [];
let timer = null;

const flush = () => {
  timer = null;
  if (!queue.length) return;
  const events = queue.splice(0, 50);
  api.post("/events", { events }).catch(() => {});
  if (queue.length) timer = setTimeout(flush, 500);
};

export function track(event) {
  queue.push(event);
  if (!timer) timer = setTimeout(flush, 1500);
}

export const trackImpressions = (workers, { source, requestId }) =>
  workers.forEach((w, i) => track({ type: "impression", workerId: w.user_id, source, position: i, requestId }));

export const trackClick = (worker, { source, position, requestId }) =>
  track({ type: "click", workerId: worker.user_id, source, position, requestId });

if (typeof window !== "undefined") window.addEventListener("pagehide", flush);
