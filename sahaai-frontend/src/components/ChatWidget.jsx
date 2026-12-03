import { Fragment, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Mic, MicOff, Send, Sparkles, Volume2, X } from "lucide-react";
import { api, BASE_URL, getAccessToken, refreshSession } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { useI18n } from "../i18n";
import { canListen, canSpeak, listen, speak, stopSpeaking } from "../lib/speech";
import WorkerRecommendations from "./WorkerRecommendations";
import { notifyWalletChanged } from "./WalletPanel";

/** Fired when the assistant changed data (detail: tool names), so open screens can reload. */
export const DATA_CHANGED_EVENT = "sahaai:data-changed";
/** The navbar's Help button toggles the assistant; the widget reports open/closed back. */
export const TOGGLE_CHAT_EVENT = "sahaai:toggle-chat";
export const CHAT_STATE_EVENT = "sahaai:chat-state";

const SUGGESTION_KEYS = {
  household: ["chat.suggest.h1", "chat.suggest.h2", "chat.suggest.h3"],
  worker: ["chat.suggest.w1", "chat.suggest.w2", "chat.suggest.w3"],
  admin: ["chat.suggest.a1", "chat.suggest.a2"],
};

// One conversation per browser tab; the server keeps the (PII-masked) history under this id.
const sessionId = (() => {
  try {
    let id = sessionStorage.getItem("sahaai_chat_session");
    if (!id) {
      id = `s-${Math.random().toString(36).slice(2, 12)}`;
      sessionStorage.setItem("sahaai_chat_session", id);
    }
    return id;
  } catch {
    return `s-${Math.random().toString(36).slice(2, 12)}`;
  }
})();

async function postChat(message, language) {
  const send = () =>
    fetch(`${BASE_URL}/ai/chat`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${getAccessToken()}` },
      body: JSON.stringify({ message, sessionId, language }),
    });

  let res = await send();
  if (res.status === 401 && getAccessToken()) {
    // Access token expired: refresh once (same flow the axios client uses) and retry.
    await refreshSession();
    res = await send();
  }
  return res;
}

/** Reads the SSE stream: text chunks go to onToken, recommended workers to onWorkers. */
async function readStream(res, { onToken, onWorkers, onDone }) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split("\n\n");
    buffer = events.pop();
    for (const evt of events) {
      const name = /^event: (.*)$/m.exec(evt)?.[1];
      const data = /^data: (.*)$/m.exec(evt)?.[1];
      if (!data) continue;
      try {
        if (name === "token") onToken(JSON.parse(data).text);
        else if (name === "workers") onWorkers(JSON.parse(data).workers);
        else if (name === "done") onDone?.(JSON.parse(data));
      } catch {
        // ignore a malformed event rather than break the whole reply
      }
    }
  }
}

/** Shows **bold** as bold (the model often uses it) instead of printing the asterisks. Nothing else is interpreted. */
function RichText({ text }) {
  return text.split(/(\*\*[^*\n]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong> : part,
  );
}

export default function ChatWidget() {
  const { user } = useAuth();
  const { t, lang, speechLang } = useI18n();
  const [open, setOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const stopListening = useRef(null);
  // Voice conversation: a spoken message is sent at once, the reply is read aloud,
  // then the mic opens again for the answer (e.g. "yes, book her"). Silence ends it.
  const voiceMode = useRef(false);
  const [speaking, setSpeaking] = useState(false);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  // short note under the input when the mic heard nothing or failed (cleared on the next try)
  const [micNote, setMicNote] = useState(null);
  useEffect(() => {
    if (!micNote) return undefined;
    const id = setTimeout(() => setMicNote(null), 6000);
    return () => clearTimeout(id);
  }, [micNote]);
  // null = still checking; otherwise the backend's /ai/status payload
  const [status, setStatus] = useState(null);
  const endRef = useRef(null);
  const online = status?.online !== false; // optimistic while checking

  useEffect(() => {
    const toggle = () => setOpen((o) => !o);
    window.addEventListener(TOGGLE_CHAT_EVENT, toggle);
    return () => window.removeEventListener(TOGGLE_CHAT_EVENT, toggle);
  }, []);
  useEffect(() => {
    window.dispatchEvent(new CustomEvent(CHAT_STATE_EVENT, { detail: { open } }));
  }, [open]);

  // Re-check while the panel is open, so the widget recovers on its own once the
  // AI service comes up (previously one failed check disabled it until a reload).
  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    const check = () =>
      api
        .get("/ai/status")
        .then(({ data }) => !cancelled && setStatus(data.data))
        .catch(() => !cancelled && setStatus({ online: false, reason: "backend not reachable" }));
    check();
    const timer = setInterval(check, 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [open]);

  const statusLine = !status
    ? t("chat.status.connecting")
    : !status.online
      ? t("chat.status.offline")
      : status.database && status.database !== "connected"
        ? t("chat.status.db")
        : status.llm === "not_configured"
          ? t("chat.status.nokey")
          : status.rag && !["ready", "unknown"].includes(status.rag)
            ? t("chat.status.warming")
            : t("chat.status.ready");

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, open]);

  const ask = async (text, { voice = false } = {}) => {
    const message = text.trim();
    if (!message || busy) return;
    voiceMode.current = voice;
    let reply = "";
    setInput("");
    setBusy(true);
    setMessages((m) => [...m, { role: "user", text: message }, { role: "bot", text: "" }]);

    const patchLast = (fn) =>
      setMessages((m) => m.map((msg, i) => (i === m.length - 1 ? { ...msg, text: fn(msg.text) } : msg)));

    const setLastWorkers = (workers) =>
      setMessages((m) => m.map((msg, i) => (i === m.length - 1 ? { ...msg, workers } : msg)));

    try {
      const res = await postChat(message, lang);
      if (!res.ok || !res.headers.get("content-type")?.includes("text/event-stream")) {
        const body = await res.json().catch(() => ({}));
        reply = res.status === 429 ? t("chat.err.too_fast") : body.message || t("chat.err.generic");
        patchLast(() => reply);
      } else {
        await readStream(res, { onToken: (tok) => {
            reply += tok;
            patchLast((prev) => prev + tok);
          },
          onDone: ({ changed } = {}) => {
            if (changed?.length) {
              window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: changed }));
              notifyWalletChanged();
            }
          }, onWorkers: setLastWorkers });
      }
      // a reply arrived, so the assistant is reachable again
      setStatus((st) => (st && !st.online ? { ...st, online: true } : st));
    } catch {
      reply = t("chat.err.network");
      patchLast(() => reply);
    } finally {
      setBusy(false);
    }
    if (voice && reply) {
      setSpeaking(true);
      await speak(reply, speechLang);
      setSpeaking(false);
      if (voiceMode.current && openRef.current) startListening();
    }
  };

  const suggestions = (SUGGESTION_KEYS[user?.role] || SUGGESTION_KEYS.household).map((k) => t(k));

  const startListening = () => {
    setListening(true);
    setMicNote(null);
    let heard = false;
    stopListening.current = listen(speechLang, {
      onText: (text) => {
        heard = true;
        ask(text, { voice: true }); // spoken → sent straight away
      },
      onEnd: () => {
        setListening(false);
        if (!heard) voiceMode.current = false; // silence ends the voice conversation
      },
      onError: (kind) => {
        setListening(false);
        voiceMode.current = false;
        setMicNote(
          kind === "no-speech" ? t("chat.mic_no_speech") : kind === "not-allowed" ? t("chat.mic_denied") : t("chat.mic_failed"),
        );
      },
    });
  };

  const toggleMic = () => {
    if (listening || speaking) {
      voiceMode.current = false;
      stopListening.current?.();
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    stopSpeaking();
    startListening();
  };

  // closing the panel ends any voice conversation
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
    if (!open) {
      voiceMode.current = false;
      stopListening.current?.();
      stopSpeaking();
    }
  }, [open]);

  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.section
            className="chat-panel"
            initial={{ opacity: 0, y: 16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.97 }}
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
            aria-label={t("chat.title")}
          >
            <header className="chat-head">
              <span className="chat-avatar">
                <Sparkles size={15} />
              </span>
              <div>
                <strong>{t("chat.title")}</strong>
                <small>{statusLine}</small>
              </div>
              <button className="modal-close" onClick={() => setOpen(false)} aria-label={t("chat.close")}>
                <X size={17} />
              </button>
            </header>

            <div className="chat-body">
              {messages.length === 0 && (
                <div className="chat-empty">
                  <p>{t("chat.greeting", { name: user?.full_name ? ` ${user.full_name.split(" ")[0]}` : "" })}</p>
                  {suggestions.map((s) => (
                    <button key={s} className="chat-suggestion" onClick={() => ask(s)} disabled={!online}>
                      {s}
                    </button>
                  ))}
                </div>
              )}
              {messages.map((m, i) => (
                <Fragment key={i}>
                  <div className={`chat-msg chat-msg-${m.role}`}>
                    {m.text ? (m.role === "bot" ? <RichText text={m.text} /> : m.text) : busy && i === messages.length - 1 ? <span className="chat-typing"><i /><i /><i /></span> : ""}
                    {m.role === "bot" && m.text && canSpeak() && !(busy && i === messages.length - 1) && (
                      <button
                        type="button"
                        className="chat-speak"
                        onClick={() => speak(m.text, speechLang)}
                        aria-label={t("chat.listen")}
                        title={t("chat.listen")}
                      >
                        <Volume2 size={14} />
                      </button>
                    )}
                  </div>
                  {m.workers?.length > 0 && <WorkerRecommendations workers={m.workers} onOpen={() => setOpen(false)} />}
                </Fragment>
              ))}
              <div ref={endRef} />
            </div>

            <form
              className="chat-input"
              onSubmit={(e) => {
                e.preventDefault();
                ask(input);
              }}
            >
              <input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  !online
                    ? t("chat.offline_placeholder")
                    : listening
                      ? t("chat.listening")
                      : speaking
                        ? t("chat.speaking")
                        : t("chat.placeholder")
                }
                maxLength={2000}
                disabled={!online}
                lang={lang}
              />
              {canListen() && (
                <button
                  type="button"
                  className={`btn btn-ghost btn-sm chat-mic ${listening ? "chat-mic-on" : ""} ${speaking ? "chat-mic-speaking" : ""}`}
                  onClick={toggleMic}
                  disabled={!online || (busy && !listening)}
                  aria-label={listening || speaking ? t("chat.mic_stop") : t("chat.mic")}
                  title={listening || speaking ? t("chat.mic_stop") : t("chat.mic")}
                >
                  {listening || speaking ? <MicOff size={15} /> : <Mic size={15} />}
                </button>
              )}
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !input.trim() || !online} aria-label={t("chat.send")}>
                <Send size={15} />
              </button>
            </form>
            {micNote && (
              <p className="chat-mic-note" role="status">
                {micNote}
              </p>
            )}
          </motion.section>
        )}
      </AnimatePresence>

    </>
  );
}
