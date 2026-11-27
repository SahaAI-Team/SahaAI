import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { AlertCircle, Eye, EyeOff, Home, HardHat, Sparkles, ChefHat, Baby } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { useI18n } from "../i18n";
import { BrandTile, Wordmark } from "../components/BrandLogo";
import { LanguageOptions, LanguageSwitch } from "../components/LanguagePicker";

const ROLES = [
  { value: "household", title: "register.role_household", hint: "register.role_household_hint", icon: Home },
  { value: "worker", title: "register.role_worker", hint: "register.role_worker_hint", icon: HardHat },
];

export default function Register() {
  const { register } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const { t, lang, setLang } = useI18n();

  const [role, setRole] = useState("household");
  const [form, setForm] = useState({ fullName: "", email: "", phone: "", password: "" });
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const update = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    const result = await register({ ...form, role, language: lang });
    setLoading(false);
    if (result.ok) {
      toast.success(t("register.created"));
      navigate("/login");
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
          <h2>{role === "worker" ? t("register.visual_worker_title") : t("register.visual_household_title")}</h2>
          <p>{role === "worker" ? t("register.visual_worker_body") : t("register.visual_household_body")}</p>
        </div>

        <div className="hero-services" style={{ justifyContent: "flex-start" }}>
          {[Sparkles, ChefHat, Baby].map((Icon, i) => (
            <motion.span
              key={i}
              className="hero-service-pill"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: 0.15 + i * 0.1, duration: 0.3 }}
            >
              <Icon size={15} strokeWidth={2} />
            </motion.span>
          ))}
        </div>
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
          <h1>{t("register.title")}</h1>
          <p className="auth-form-sub">
            {t("register.have_account")} <Link to="/login">{t("login.title")}</Link>
          </p>

          <div className="role-toggle" role="radiogroup" aria-label={t("register.account_type")}>
            {ROLES.map(({ value, title, hint, icon: Icon }) => (
              <button
                type="button"
                key={value}
                role="radio"
                aria-checked={role === value}
                onClick={() => setRole(value)}
                className={`role-option ${role === value ? "role-option-active" : ""}`}
              >
                <Icon size={18} strokeWidth={2} style={{ color: role === value ? "var(--marigold)" : "var(--ink-2)", marginBottom: 8 }} />
                <strong>{t(title)}</strong>
                <span>{t(hint)}</span>
              </button>
            ))}
          </div>

          {error && (
            <div className="form-banner" style={{ marginBottom: 16 }}>
              <AlertCircle size={16} strokeWidth={2.2} />
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit}>
            <div className="field">
              <span className="field-label">{t("register.language")}</span>
              <LanguageOptions value={lang} onChange={setLang} size="sm" />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="fullName">
                {t("register.full_name")}
              </label>
              <input
                id="fullName"
                required
                className="input"
                placeholder="Asha Patil"
                value={form.fullName}
                onChange={update("fullName")}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="email">
                {t("login.email")}
              </label>
              <input
                id="email"
                type="email"
                required
                className="input"
                placeholder="you@example.com"
                value={form.email}
                onChange={update("email")}
              />
            </div>

            <div className="field">
              <label className="field-label" htmlFor="phone">
                {t("register.phone")} <span style={{ color: "var(--ink-2)", fontWeight: 400 }}>({t("common.optional")})</span>
              </label>
              <input
                id="phone"
                type="tel"
                className="input"
                placeholder="98765 43210"
                value={form.phone}
                onChange={update("phone")}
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
                  minLength={6}
                  className="input"
                  placeholder={t("register.password_hint")}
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
              {loading ? t("register.creating") : t("register.submit")}
            </motion.button>
          </form>

          <p style={{ fontSize: 12.5, color: "var(--ink-2)", textAlign: "center", marginTop: 20 }}>
            {t("auth.terms")}
          </p>
        </motion.div>
      </div>
    </div>
  );
}
