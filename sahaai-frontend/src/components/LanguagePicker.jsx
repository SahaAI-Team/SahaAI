import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Check, ChevronDown, Languages, Volume2 } from "lucide-react";
import { LANGUAGES, translate, useI18n } from "../i18n";
import { BrandTile } from "./BrandLogo";
import { api } from "../lib/api";
import { speak } from "../lib/speech";
import { useAuth } from "../context/AuthContext";
import { cx } from "../lib/utils";

/** Saves the choice on the account too (if logged in), so it follows the user to any device. */
export function useChangeLanguage() {
  const { setLang } = useI18n();
  const { user, updateUser } = useAuth();
  return async (code) => {
    setLang(code);
    if (user && user.preferred_language !== code) {
      try {
        const { data } = await api.patch("/auth/me/preferences", { language: code });
        updateUser(data.data);
      } catch {
        // offline: the local choice still applies
      }
    }
  };
}

/** Big, picture-free language buttons — readable even if you can't read English. */
export function LanguageOptions({ value, onChange, size = "lg" }) {
  return (
    <div className={cx("lang-options", size === "sm" && "lang-options-sm")} role="radiogroup" aria-label="Language / भाषा">
      {LANGUAGES.map((l) => (
        <div key={l.code} className="lang-option-row">
          <button
            type="button"
            role="radio"
            aria-checked={value === l.code}
            className={cx("lang-option", value === l.code && "lang-option-active")}
            onClick={() => onChange(l.code)}
          >
            <strong lang={l.code}>{l.native}</strong>
            {l.code !== "en" && <span>{l.english}</span>}
            {value === l.code && <Check size={18} className="lang-option-check" />}
          </button>
          <button
            type="button"
            className="lang-speak"
            aria-label={`${l.english}: listen`}
            onClick={() => speak(translate(l.code, "lang.spoken"), l.speech)}
          >
            <Volume2 size={18} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** Full-screen chooser shown the first time the app opens. */
export function LanguageGate({ children }) {
  const { chosen, lang, t } = useI18n();
  const change = useChangeLanguage();
  const [pick, setPick] = useState(lang);
  if (chosen) return children;
  return (
    <div className="lang-gate">
      <motion.div
        className="lang-gate-card"
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
      >
        <BrandTile className="lang-gate-mark" />
        <h1>
          <Languages size={22} /> {t("lang.choose_title")}
        </h1>
        <p className="lang-gate-sub">Choose your language · अपनी भाषा चुनें · तुमची भाषा निवडा</p>
        <LanguageOptions value={pick} onChange={setPick} />
        <button className="btn btn-primary btn-block lang-gate-continue" onClick={() => change(pick)}>
          {translate(pick, "lang.continue")}
        </button>
      </motion.div>
    </div>
  );
}

/** Compact switcher for the navbar / auth pages. */
export function LanguageSwitch({ align = "right" }) {
  const { lang, t } = useI18n();
  const change = useChangeLanguage();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const current = LANGUAGES.find((l) => l.code === lang);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => !ref.current?.contains(e.target) && setOpen(false);
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  return (
    <div className="lang-switch" ref={ref}>
      <button
        type="button"
        className="btn btn-ghost lang-switch-btn"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t("lang.change")}
      >
        <Languages size={16} />
        <span>{current?.native}</span>
        <ChevronDown size={14} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.ul
            role="listbox"
            className={cx("lang-menu", align === "left" && "lang-menu-left")}
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.15 }}
          >
            {LANGUAGES.map((l) => (
              <li key={l.code}>
                <button
                  type="button"
                  role="option"
                  aria-selected={l.code === lang}
                  onClick={() => {
                    change(l.code);
                    setOpen(false);
                  }}
                >
                  <span lang={l.code}>{l.native}</span>
                  {l.code === lang && <Check size={15} />}
                </button>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
