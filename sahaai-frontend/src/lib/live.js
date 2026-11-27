import { useEffect, useRef, useState } from "react";
import { BASE_URL, getAccessToken, refreshSession } from "./api";

/**
 * Live salary updates.
 * One shared Server-Sent Events connection to GET /api/v1/live (fetch-based, so it can send the
 * Bearer token — EventSource can't). Each "salary" event is re-broadcast in the page as a
 * `sahaai:salary` window event. Changes made in this tab are broadcast locally right away too,
 * and every subscriber also polls, so updates never depend on the stream alone.
 */
export const SALARY_EVENT = "sahaai:salary";

let controller = null;
let subscribers = 0;
let connected = false;
const statusListeners = new Set();

const setConnected = (v) => {
  connected = v;
  statusListeners.forEach((fn) => fn(v));
};

/** Tell every salary view in this tab that a booking's salary changed. */
export function notifySalaryChanged(bookingId, month) {
  window.dispatchEvent(new CustomEvent(SALARY_EVENT, { detail: { bookingId: String(bookingId), month, local: true } }));
}

async function connect() {
  let delay = 2000;
  while (subscribers > 0) {
    controller = new AbortController();
    try {
      let token = getAccessToken();
      let res = await fetch(`${BASE_URL}/live`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: "include",
        signal: controller.signal,
      });
      if (res.status === 401) {
        token = await refreshSession();
        res = await fetch(`${BASE_URL}/live`, { headers: { Authorization: `Bearer ${token}` }, credentials: "include", signal: controller.signal });
      }
      if (!res.ok || !res.body) throw new Error(`live ${res.status}`);
      setConnected(true);
      delay = 2000;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n\n")) !== -1) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const event = /^event: (.+)$/m.exec(block)?.[1];
          const data = /^data: (.+)$/m.exec(block)?.[1];
          if (event === "salary" && data) {
            try {
              window.dispatchEvent(new CustomEvent(SALARY_EVENT, { detail: JSON.parse(data) }));
            } catch {
              /* ignore malformed */
            }
          }
        }
      }
    } catch (err) {
      if (err?.name === "AbortError") break;
    }
    setConnected(false);
    if (subscribers > 0) await new Promise((r) => setTimeout(r, delay));
    delay = Math.min(delay * 2, 30000);
  }
  setConnected(false);
}

function subscribe() {
  subscribers++;
  if (subscribers === 1) void connect();
  return () => {
    subscribers--;
    if (subscribers === 0) controller?.abort();
  };
}

/**
 * Calls `onChange(detail)` whenever a salary changes (filtered by bookingId when given),
 * and every `pollMs` as a fallback. Returns whether the live stream is connected.
 */
export function useSalaryLive(onChange, { bookingId, pollMs = 30000 } = {}) {
  const cb = useRef(onChange);
  cb.current = onChange;
  const [isLive, setIsLive] = useState(connected);

  useEffect(() => {
    const unsubscribe = subscribe();
    statusListeners.add(setIsLive);
    let timer = null;
    const onEvent = (e) => {
      if (bookingId && e.detail?.bookingId !== String(bookingId)) return;
      clearTimeout(timer); // coalesce bursts (e.g. several days marked quickly)
      timer = setTimeout(() => cb.current(e.detail), 250);
    };
    window.addEventListener(SALARY_EVENT, onEvent);
    const poll = setInterval(() => document.visibilityState === "visible" && cb.current({ reason: "poll" }), pollMs);
    const onVisible = () => document.visibilityState === "visible" && cb.current({ reason: "visible" });
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      unsubscribe();
      statusListeners.delete(setIsLive);
      window.removeEventListener(SALARY_EVENT, onEvent);
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(poll);
      clearTimeout(timer);
    };
  }, [bookingId, pollMs]);

  return isLive;
}
