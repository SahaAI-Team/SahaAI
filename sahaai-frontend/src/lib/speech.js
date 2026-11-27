/**
 * Free, on-device speech: no API key, no server.
 *  - In the Android app: Android's own speech recogniser + text-to-speech engine
 *    (via @capacitor-community/speech-recognition and /text-to-speech). The WebView inside the
 *    app has neither Web Speech API, so the browser path below can't work there.
 *  - In a browser: the Web Speech API.
 * Everything degrades silently when unsupported.
 *
 *   speak(text, lang)            → Promise that resolves when it has finished talking
 *   listen(lang, { onText, onEnd, onError }) → stop()
 */
import { isNativeApp } from "./pwa";

const native = isNativeApp();
// Return the MODULE, never the plugin itself from a promise: Capacitor plugin proxies
// throw on ".then", so resolving a promise with one fails ("then() is not implemented").
const sttModule = () => import("@capacitor-community/speech-recognition");
const ttsModule = () => import("@capacitor-community/text-to-speech");

/* ---------------- speaking ---------------- */

const webTTS = typeof window !== "undefined" && "speechSynthesis" in window;
export const canSpeak = () => native || webTTS;

// Language codes the phone's TTS can't say fall back: Marathi → Hindi (same script) → English (India)
const ttsChain = (lang) => [lang, lang.startsWith("mr") ? "hi-IN" : null, "en-IN"].filter(Boolean);

async function speakNative(text, lang) {
  const { TextToSpeech: TTS } = await ttsModule();
  let use = lang;
  for (const l of ttsChain(lang)) {
    try {
      if ((await TTS.isLanguageSupported({ lang: l })).supported) {
        use = l;
        break;
      }
    } catch {
      break; // older engines can't answer: just try the requested language
    }
  }
  await TTS.speak({ text, lang: use, rate: 0.95, pitch: 1, volume: 1, category: "playback" });
}

function speakWeb(text, lang) {
  return new Promise((resolve) => {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    // Prefer an installed voice for this language (Hindi voices often read Marathi well too)
    const voices = window.speechSynthesis.getVoices();
    const base = lang.split("-")[0];
    u.voice =
      voices.find((v) => v.lang === lang) ||
      voices.find((v) => v.lang?.startsWith(base)) ||
      (base === "mr" ? voices.find((v) => v.lang?.startsWith("hi")) : undefined) ||
      null;
    u.rate = 0.95;
    u.onend = resolve;
    u.onerror = resolve;
    window.speechSynthesis.speak(u);
  });
}

/** Reads text aloud. Resolves when finished (or immediately if speech isn't available). */
export async function speak(text, lang = "en-IN") {
  if (!text || !canSpeak()) return false;
  const clean = text.replace(/[*_#`>|]/g, " ").replace(/\s+/g, " ").trim(); // don't read markdown symbols
  try {
    if (native) await speakNative(clean, lang);
    else await speakWeb(clean, lang);
    return true;
  } catch {
    return false;
  }
}

export async function stopSpeaking() {
  try {
    if (native) await (await ttsModule()).TextToSpeech.stop();
    else if (webTTS) window.speechSynthesis.cancel();
  } catch {
    /* nothing to stop */
  }
}

/* ---------------- listening ---------------- */

const WebRecognition =
  typeof window !== "undefined" ? window.SpeechRecognition || window.webkitSpeechRecognition : null;
export const canListen = () => native || Boolean(WebRecognition);

const MAX_LISTEN_MS = 15000; // never leave the mic on forever
// "Didn't understand" is the plugin's message for any other recogniser code (e.g. NO_SPEECH_DETECTED)
const SILENCE = /no match|no speech|speech timeout|didn't understand/i;

/** One recognition attempt. Rejects with the plugin's message. */
const recogniseOnce = (stt, lang) =>
  stt.start({ language: lang, maxResults: 1, partialResults: false, popup: false });


function listenNative(lang, { onText, onEnd, onError }) {
  let stopped = false;
  let stt = null;
  let cancelDeadline = () => {};
  (async () => {
    try {
      stt = (await sttModule()).SpeechRecognition;
      const { available } = await stt.available();
      if (!available) throw new Error("unavailable");
      let perm = await stt.checkPermissions();
      if (perm.speechRecognition !== "granted") perm = await stt.requestPermissions();
      if (perm.speechRecognition !== "granted") throw new Error("not-allowed");
      if (stopped) return;
      // a recogniser that never answers must not leave the mic button stuck on "listening"
      const deadline = new Promise((resolve) => {
        const id = setTimeout(() => {
          stt?.stop().catch(() => {});
          resolve(null);
        }, MAX_LISTEN_MS);
        cancelDeadline = () => clearTimeout(id);
      });
      const attempt = () => Promise.race([recogniseOnce(stt, lang), deadline]);
      let res;
      const t0 = Date.now();
      try {
        res = await attempt();
      } catch (e) {
        // Android quirk: starting a new session cancels the previous recogniser, and that stale
        // "cancelled" error lands on the NEW request within a few ms. Starting again then works.
        if (stopped || Date.now() - t0 > 800) throw e;
        await new Promise((r) => setTimeout(r, 250));
        if (stopped) return;
        res = await attempt();
      }
      const text = res?.matches?.[0]?.trim();
      if (stopped) return;
      if (text) onText?.(text);
      else onError?.("no-speech");
    } catch (e) {
      if (stopped) return;
      const msg = String(e?.message || e);
      onError?.(SILENCE.test(msg) ? "no-speech" : /not-allowed|permission/i.test(msg) ? "not-allowed" : msg);
    } finally {
      cancelDeadline();
      onEnd?.();
    }
  })();
  return () => {
    stopped = true;
    cancelDeadline();
    stt?.stop().catch(() => {});
  };
}

function listenWeb(lang, { onText, onEnd, onError }) {
  const r = new WebRecognition();
  r.lang = lang;
  r.interimResults = false;
  r.maxAlternatives = 1;
  r.onresult = (e) => onText?.(e.results[0][0].transcript);
  r.onerror = (e) => (e.error === "aborted" ? null : onError?.(e.error));
  r.onend = () => onEnd?.();
  r.start();
  return () => r.stop();
}

/** Starts one dictation in `lang` (en-IN / hi-IN / mr-IN); calls onText with the final transcript. Returns stop(). */
export function listen(lang, handlers) {
  if (!canListen()) return () => {};
  return native ? listenNative(lang, handlers) : listenWeb(lang, handlers);
}
