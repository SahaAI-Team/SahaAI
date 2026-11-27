import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import {
  ChefHat,
  Baby,
  HeartHandshake,
  Car,
  Sparkles,
  ShieldCheck,
  Star,
  BadgeCheck,
  ArrowRight,
} from "lucide-react";
import { useI18n } from "../i18n";
import { BrandTile, Wordmark } from "../components/BrandLogo";
import { LanguageSwitch } from "../components/LanguagePicker";

const SERVICES = [
  { icon: Sparkles, key: "maid" },
  { icon: ChefHat, key: "cook" },
  { icon: Baby, key: "babysitter" },
  { icon: HeartHandshake, key: "caregiver" },
  { icon: Car, key: "driver" },
];

const STEPS = [1, 2, 3];
const TRUST = [
  { icon: ShieldCheck, n: 1 },
  { icon: Star, n: 2 },
  { icon: BadgeCheck, n: 3 },
];

const fadeUp = {
  hidden: { opacity: 0, y: 18 },
  show: (i = 0) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.5, delay: i * 0.08, ease: "easeOut" },
  }),
};

export default function Landing() {
  const { t } = useI18n();
  return (
    <div>
      <header className="landing-nav">
        <div className="landing-nav-inner">
          <Link to="/" className="brand">
            <BrandTile />
            <Wordmark />
          </Link>
          <div className="landing-nav-actions">
            <LanguageSwitch />
            <Link to="/login" className="btn btn-ghost">
              {t("login.title")}
            </Link>
            <Link to="/register" className="btn btn-primary">
              {t("landing.get_started")}
            </Link>
          </div>
        </div>
      </header>

      <section className="hero">
        <div className="hero-grid-bg" aria-hidden="true" />
        <motion.div
          className="hero-inner"
          initial="hidden"
          animate="show"
          variants={{ show: { transition: { staggerChildren: 0.08 } } }}
        >
          <motion.span variants={fadeUp} className="hero-eyebrow">
            <span className="hero-eyebrow-dot" />
            {t("landing.eyebrow")}
          </motion.span>
          <motion.h1 variants={fadeUp}>{t("landing.title")}</motion.h1>
          <motion.p variants={fadeUp} className="hero-sub">
            {t("landing.sub")}
          </motion.p>
          <motion.div variants={fadeUp} className="hero-actions">
            <Link to="/register" className="btn btn-primary">
              {t("landing.find_help")} <ArrowRight size={16} strokeWidth={2.4} />
            </Link>
            <Link to="/register" className="btn btn-outline">
              {t("landing.find_work")}
            </Link>
          </motion.div>
          <motion.div variants={fadeUp} className="hero-services">
            {SERVICES.map(({ icon: Icon, key }) => (
              <span key={key} className="hero-service-pill">
                <Icon size={15} strokeWidth={2} />
                {t(`service.${key}`)}
              </span>
            ))}
          </motion.div>
        </motion.div>
      </section>

      <section className="section">
        <div className="section-head">
          <h2>{t("landing.steps_title")}</h2>
          <p>{t("landing.steps_sub")}</p>
        </div>
        <div className="steps-row">
          {STEPS.map((n, i) => (
            <motion.div
              key={n}
              className="step-cell"
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-60px" }}
              transition={{ duration: 0.45, delay: i * 0.1 }}
            >
              <div className="step-index">{String(i + 1).padStart(2, "0")}</div>
              <h3>{t(`landing.step${n}_title`)}</h3>
              <p>{t(`landing.step${n}_body`)}</p>
            </motion.div>
          ))}
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <h2>{t("landing.trust_title")}</h2>
          <p>{t("landing.trust_sub")}</p>
        </div>
        <div className="trust-row">
          {TRUST.map((item, i) => (
            <motion.div
              key={item.n}
              className="card trust-card"
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-60px" }}
              transition={{ duration: 0.45, delay: i * 0.08 }}
            >
              <item.icon size={22} strokeWidth={1.8} />
              <h3>{t(`landing.trust${item.n}_title`)}</h3>
              <p>{t(`landing.trust${item.n}_body`)}</p>
            </motion.div>
          ))}
        </div>
      </section>

      <section className="cta-band">
        <motion.h2
          initial={{ opacity: 0, y: 14 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5 }}
        >
          {t("landing.cta")}
        </motion.h2>
        <div className="hero-actions">
          <Link to="/register" className="btn btn-primary">
            {t("register.title")}
          </Link>
          <Link to="/login" className="btn btn-outline">
            {t("landing.have_one")}
          </Link>
        </div>
      </section>

      <footer className="landing-footer">
        <span>© {new Date().getFullYear()} SahaAI</span>
        <span>{t("landing.footer")}</span>
      </footer>
    </div>
  );
}
