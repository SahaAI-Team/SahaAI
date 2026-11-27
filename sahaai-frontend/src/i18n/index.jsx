import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import en from "./en";
import hi from "./hi";
import mr from "./mr";
import { setLocale } from "../lib/utils";

/**
 * Tiny i18n layer (no extra packages): English, Hindi and Marathi.
 *   const { t, lang, setLang } = useI18n();
 *   t("booking.sent")                 -> translated string
 *   t("chat.greeting", { name })      -> "{name}" placeholders are filled in
 * Missing keys fall back to English, then to the key itself, so a half-translated
 * screen still works. scripts/check-i18n.mjs fails the build if a language misses keys.
 */
export const LANGUAGES = [
  { code: "en", native: "English", english: "English", locale: "en-IN", speech: "en-IN" },
  { code: "hi", native: "हिंदी", english: "Hindi", locale: "hi-IN", speech: "hi-IN" },
  { code: "mr", native: "मराठी", english: "Marathi", locale: "mr-IN", speech: "mr-IN" },
];
const DICTS = { en, hi, mr };
const STORAGE_KEY = "sahaai_lang";

const readStored = () => {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return DICTS[v] ? v : null;
  } catch {
    return null;
  }
};

export const translate = (lang, key, vars) => {
  const raw = DICTS[lang]?.[key] ?? en[key] ?? key;
  return vars ? raw.replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m)) : raw;
};

const I18nContext = createContext(null);

export function I18nProvider({ children }) {
  const [stored, setStored] = useState(readStored);
  const lang = stored || "en";
  const meta = LANGUAGES.find((l) => l.code === lang) || LANGUAGES[0];

  useEffect(() => {
    document.documentElement.lang = lang;
    setLocale(meta.locale);
  }, [lang, meta.locale]);

  const setLang = useCallback((code) => {
    if (!DICTS[code]) return;
    try {
      localStorage.setItem(STORAGE_KEY, code);
    } catch {
      // private mode: the choice lasts for this session only
    }
    setStored(code);
  }, []);

  const t = useCallback((key, vars) => translate(lang, key, vars), [lang]);

  const value = useMemo(
    () => ({ lang, setLang, t, chosen: Boolean(stored), locale: meta.locale, speechLang: meta.speech }),
    [lang, setLang, t, stored, meta],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used within I18nProvider");
  return ctx;
}
