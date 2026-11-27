import { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ClipboardList, Search } from "lucide-react";
import { Link } from "react-router-dom";
import { api, extractErrorMessage } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { useI18n } from "../i18n";
import BookingCard from "../components/BookingCard";
import EmptyState from "../components/EmptyState";
import Spinner from "../components/Spinner";

const TABS = ["all", "pending", "accepted", "completed", "rejected", "cancelled"];

export default function MyBookings() {
  const { user } = useAuth();
  const toast = useToast();
  const { t } = useI18n();
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState("all");

  const isWorker = user?.role === "worker";

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const { data } = await api.get("/bookings/my");
        if (!cancelled) setBookings(data.data);
      } catch (error) {
        toast.error(extractErrorMessage(error));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = useMemo(() => {
    if (tab === "all") return bookings;
    return bookings.filter((b) => b.status === tab);
  }, [bookings, tab]);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{isWorker ? t("bookings.title_worker") : t("bookings.title_household")}</h1>
          <p>{isWorker ? t("bookings.sub_worker") : t("bookings.sub_household")}</p>
        </div>
        {!isWorker && (
          <Link to="/app/browse" className="btn btn-primary">
            {t("bookings.book_new")}
          </Link>
        )}
      </div>

      <div className="page-tabs" role="tablist">
        {TABS.map((key) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            className={`page-tab ${tab === key ? "page-tab-active" : ""}`}
            onClick={() => setTab(key)}
          >
            {tab === key && (
              <motion.span layoutId="bookings-tab-pill" className="page-tab-pill" transition={{ type: "spring", stiffness: 500, damping: 40 }} />
            )}
            {key === "all" ? t("bookings.tab_all") : t(`status.${key}`)}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="center-loader">
          <Spinner size={26} />
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={tab === "all" ? ClipboardList : Search}
          title={tab === "all" ? t("bookings.empty") : t("bookings.empty_tab", { status: t(`status.${tab}`) })}
          hint={isWorker ? t("bookings.empty_hint_worker") : t("bookings.empty_hint_household")}
          action={
            !isWorker && tab === "all" ? (
              <Link to="/app/browse" className="btn btn-primary btn-sm" style={{ marginTop: 6 }}>
                {t("nav.find_help")}
              </Link>
            ) : null
          }
        />
      ) : (
        <div className="booking-list">
          <AnimatePresence>
            {filtered.map((b, i) => (
              <BookingCard
                key={b.id}
                booking={b}
                index={i}
                viewer={isWorker ? "worker" : "household"}
              />
            ))}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}
