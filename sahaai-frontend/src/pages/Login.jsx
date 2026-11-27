import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { AlertCircle, Eye, EyeOff, ShieldCheck, Star, Clock3 } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { useI18n } from "../i18n";
import { BrandTile, Wordmark } from "../components/BrandLogo";
import { LanguageSwitch } from "../components/LanguagePicker";

export default function Login() {
  const { login } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useI18n();

  const [form, setForm] = useState({ email: "", password: "" });
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const update = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    const result = await login(form);
    setLoading(false);
    if (result.ok) {
      toast.success(t("login.welcome", { name: result.user.full_name.split(" ")[0] }));
      navigate(location.state?.from || "/app", { replace: true });
    } else {
      setError(result.message);
    }
  };

  return (
    <div className="auth-shell">
      <div className="auth-visual">
        <div className="auth-visual-grid" aria-hidden="true" />
        <Link to="/" className="auth-visual-top">
          <BrandTile />
          <Wordmark />
        </Link>

        <div className="auth-visual-copy">
          <h2>{t("login.visual_title")}</h2>
          <p>{t("login.visual_body")}</p>
        </div>

        <motion.div
          className="auth-ticker"
          initial="hidden"
          animate="show"
          variants={{ show: { transition: { staggerChildren: 0.12, delayChildren: 0.2 } } }}
        >
          {[
            { icon: ShieldCheck, text: t("login.ticker1") },
            { icon: Star, text: t("login.ticker2") },
            { icon: Clock3, text: t("login.ticker3") },
          ].map(({ icon: Icon, text }) => (
            <motion.div
              key={text}
              variants={{ hidden: { opacity: 0, x: -16 }, show: { opacity: 1, x: 0 } }}
              className="auth-ticker-card"
            >
              <span className="auth-ticker-icon">
                <Icon size={15} strokeWidth={2.2} />
              </span>
              <span>{text}</span>
            </motion.div>
          ))}
        </motion.div>
      </div>

      <div className="auth-form-side">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
          className="auth-form-wrap"
        >
          <div className="auth-lang-row">
            <Link to="/" className="brand auth-mobile-brand">
              <BrandTile />
              <Wordmark />
            </Link>
            <LanguageSwitch align="left" />
          </div>
          <h1>{t("login.title")}</h1>
          <p className="auth-form-sub">
            {t("login.new_here")} <Link to="/register">{t("register.title")}</Link>
          </p>

          {error && (
            <div className="form-banner" style={{ marginBottom: 16 }}>
              <AlertCircle size={16} strokeWidth={2.2} />
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit}>
            <div className="field">
              <label className="field-label" htmlFor="email">
                {t("login.email")}
              </label>
              <input
                id="email"
                type="email"
                required
                autoComplete="email"
                className="input"
                placeholder="you@example.com"
                value={form.email}
                onChange={update("email")}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="password">
                {t("login.password")}
              </label>
              <div className="password-field">
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete="current-password"
                  className="input"
                  placeholder="••••••••"
                  value={form.password}
                  onChange={update("password")}
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? t("login.hide_password") : t("login.show_password")}
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>

            <motion.button
              whileTap={{ scale: 0.98 }}
              type="submit"
              className="btn btn-primary btn-block"
              disabled={loading}
              style={{ marginTop: 6 }}
            >
              {loading ? t("login.logging_in") : t("login.title")}
            </motion.button>
          </form>

          <div className="auth-divider">{t("login.divider")}</div>
          <p style={{ fontSize: 12.5, color: "var(--ink-2)", textAlign: "center" }}>{t("auth.terms")}</p>
        </motion.div>
      </div>
    </div>
  );
}
