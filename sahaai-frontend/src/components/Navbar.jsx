import { useEffect, useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import {
  Search,
  ClipboardList,
  UserCircle2,
  Star,
  MessageSquareWarning,
  ShieldAlert,
  LogOut,
  Wallet,
  Bot,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { useI18n } from "../i18n";
import { BrandTile, Wordmark } from "./BrandLogo";
import { cx } from "../lib/utils";
import { CHAT_STATE_EVENT, TOGGLE_CHAT_EVENT } from "./ChatWidget";
import { LanguageSwitch } from "./LanguagePicker";

const HOUSEHOLD_LINKS = [
  { to: "/app/browse", label: "nav.find_help", icon: Search },
  { to: "/app/bookings", label: "nav.bookings", icon: ClipboardList },
  { to: "/app/earnings", label: "nav.payments", icon: Wallet },
  { to: "/app/complaints", label: "nav.complaints", icon: MessageSquareWarning },
];

const WORKER_LINKS = [
  { to: "/app/bookings", label: "nav.requests", icon: ClipboardList },
  { to: "/app/earnings", label: "nav.earnings", icon: Wallet },
  { to: "/app/profile", label: "nav.my_profile", icon: UserCircle2 },
  { to: "/app/reviews", label: "nav.reviews", icon: Star },
  { to: "/app/complaints", label: "nav.complaints", icon: MessageSquareWarning },
];

const ADMIN_LINKS = [{ to: "/app/admin/complaints", label: "nav.complaints_desk", icon: ShieldAlert }];

/** Opens the SahaAI assistant (replaces the old floating button and the account initials). */
function HelpButton() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onState = (e) => setOpen(Boolean(e.detail?.open));
    window.addEventListener(CHAT_STATE_EVENT, onState);
    return () => window.removeEventListener(CHAT_STATE_EVENT, onState);
  }, []);
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.94 }}
      className={cx("help-pill", open && "help-pill-active")}
      onClick={() => window.dispatchEvent(new Event(TOGGLE_CHAT_EVENT))}
      aria-label={t("chat.open")}
      aria-expanded={open}
    >
      <span className="help-pill-icon">
        <Bot size={16} strokeWidth={2.2} />
      </span>
      <span className="help-pill-text">{t("nav.help")}</span>
    </motion.button>
  );
}

export default function Navbar() {
  const { user, logout } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const toast = useToast();

  const links =
    user?.role === "worker" ? WORKER_LINKS : user?.role === "admin" ? ADMIN_LINKS : HOUSEHOLD_LINKS;

  const handleLogout = async () => {
    await logout();
    toast.info(t("nav.signed_out"));
    navigate("/login");
  };

  return (
    <>
      <header className="navbar">
        <div className="navbar-inner">
          <NavLink to="/app" className="brand">
            <BrandTile />
            <Wordmark />
          </NavLink>

          {/* desktop: inline links in the top bar */}
          <nav className="nav-links">
            {links.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                end={to === "/app"}
                className={({ isActive }) => cx("nav-link", isActive && "nav-link-active")}
              >
                <Icon size={16} strokeWidth={2} />
                {t(label)}
              </NavLink>
            ))}
          </nav>

          <div className="navbar-right">
            <LanguageSwitch />
            <HelpButton />
            <motion.button
              whileTap={{ scale: 0.92 }}
              className="btn btn-ghost"
              onClick={handleLogout}
              aria-label={t("nav.logout")}
              title={t("nav.logout")}
            >
              <LogOut size={16} strokeWidth={2} />
            </motion.button>
          </div>
        </div>
      </header>

      {/* phones: app-style bottom tab bar (shown by CSS below 880px) */}
      <nav className="tabbar" aria-label={t("nav.menu")}>
        {links.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end={to === "/app"}
            className={({ isActive }) => cx("tabbar-item", isActive && "tabbar-item-active")}
          >
            {({ isActive }) => (
              <>
                <span className="tabbar-icon">
                  {isActive && (
                    <motion.span
                      layoutId="tabbar-pill"
                      className="tabbar-pill"
                      transition={{ type: "spring", stiffness: 500, damping: 38 }}
                    />
                  )}
                  <Icon size={20} strokeWidth={isActive ? 2.3 : 1.9} />
                </span>
                <span className="tabbar-label">{t(label)}</span>
              </>
            )}
          </NavLink>
        ))}
      </nav>
    </>
  );
}
