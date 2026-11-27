/**
 * Animated start screen (~1.8 s): the yellow tile pops in, the roof and arch draw themselves,
 * the head drops in, then "SahaAI" rises underneath. Shown once per app launch / browser session.
 */
import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { LOGO_PATHS } from "../lib/brand";

const SEEN_KEY = "sahaai:intro-seen";
const SHOW_MS = 1800;

function alreadySeen() {
  try {
    return sessionStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

export default function SplashIntro() {
  const reduce = useReducedMotion();
  const [visible, setVisible] = useState(() => !alreadySeen());

  useEffect(() => {
    if (!visible) return undefined;
    try {
      sessionStorage.setItem(SEEN_KEY, "1");
    } catch {
      /* private mode: just show it */
    }
    const t = setTimeout(() => setVisible(false), reduce ? 900 : SHOW_MS);
    return () => clearTimeout(t);
  }, [visible, reduce]);

  const { head, roof, arch, stroke } = LOGO_PATHS;
  const draw = (delay) =>
    reduce
      ? { initial: false }
      : {
          initial: { pathLength: 0, opacity: 0 },
          animate: { pathLength: 1, opacity: 1 },
          transition: { pathLength: { delay, duration: 0.5, ease: "easeInOut" }, opacity: { delay, duration: 0.01 } },
        };

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          className="splash-intro"
          role="presentation"
          exit={{ opacity: 0 }}
          transition={{ duration: 0.35, ease: "easeOut" }}
          onClick={() => setVisible(false)}
        >
          <motion.div
            className="splash-tile"
            initial={reduce ? false : { scale: 0.55, opacity: 0, rotate: -8 }}
            animate={{ scale: 1, opacity: 1, rotate: 0 }}
            transition={{ type: "spring", stiffness: 260, damping: 18 }}
          >
            <svg viewBox="0 0 64 64" width="70%" height="70%" fill="none" aria-hidden="true">
              <motion.path
                d={roof}
                stroke="currentColor"
                strokeWidth={stroke}
                strokeLinecap="round"
                strokeLinejoin="round"
                {...draw(0.2)}
              />
              <motion.path
                d={arch}
                stroke="currentColor"
                strokeWidth={stroke}
                strokeLinecap="round"
                strokeLinejoin="round"
                {...draw(0.45)}
              />
              <motion.circle
                cx={head.cx}
                cy={head.cy}
                r={head.r}
                fill="currentColor"
                initial={reduce ? false : { y: -14, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                transition={{ delay: 0.75, type: "spring", stiffness: 420, damping: 14 }}
              />
            </svg>
          </motion.div>

          <motion.div
            className="splash-word brand-word"
            initial={reduce ? false : { y: 14, opacity: 0, letterSpacing: "0.12em" }}
            animate={{ y: 0, opacity: 1, letterSpacing: "-0.01em" }}
            transition={{ delay: 0.85, duration: 0.55, ease: [0.2, 0.8, 0.2, 1] }}
          >
            Saha<span className="brand-word-ai">AI</span>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
