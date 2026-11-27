import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { useI18n } from "../i18n";

export default function NotFound() {
  const { t } = useI18n();
  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 14,
        textAlign: "center",
        padding: 24,
      }}
    >
      <motion.h1
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        style={{ fontSize: 72, fontFamily: "var(--display)", fontWeight: 800, color: "var(--marigold)" }}
      >
        404
      </motion.h1>
      <p style={{ color: "var(--ink-1)", maxWidth: 360 }}>
        {t("notfound.body")}
      </p>
      <Link to="/" className="btn btn-primary" style={{ marginTop: 10 }}>
        {t("notfound.home")}
      </Link>
    </div>
  );
}
