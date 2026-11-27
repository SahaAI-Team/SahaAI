import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Search, Users } from "lucide-react";
import { api, extractErrorMessage, SERVICE_TYPES } from "../../lib/api";
import { useToast } from "../../context/ToastContext";
import { useI18n } from "../../i18n";
import { trackClick, trackImpressions } from "../../lib/events";
import WorkerCard from "../../components/WorkerCard";
import ForYouFeed from "../../components/ForYouFeed";
import EmptyState from "../../components/EmptyState";
import Spinner from "../../components/Spinner";

const EMPTY_FILTERS = { serviceType: "", city: "", minExperience: "", maxHourlyRate: "" };

export default function BrowseWorkers() {
  const toast = useToast();
  const { t } = useI18n();
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [applied, setApplied] = useState(EMPTY_FILTERS);
  const [workers, setWorkers] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = async (activeFilters) => {
    setLoading(true);
    try {
      const params = Object.fromEntries(Object.entries(activeFilters).filter(([, v]) => v !== ""));
      const { data } = await api.get("/workers", { params });
      setWorkers(data.data);
      setApplied(activeFilters);
      trackImpressions(data.data.slice(0, 20), { source: "search" });
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(EMPTY_FILTERS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmit = (e) => {
    e.preventDefault();
    load(filters);
  };

  const update = (key) => (e) => setFilters((f) => ({ ...f, [key]: e.target.value }));

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{t("browse.title")}</h1>
          <p>{t("browse.sub")}</p>
        </div>
      </div>

      <ForYouFeed serviceType={applied.serviceType || undefined} city={applied.city || undefined} />

      <form className="filter-bar" onSubmit={handleSubmit}>
        <div className="filter-bar-search">
          <Search size={15} />
          <input
            className="input"
            placeholder={t("browse.city_placeholder")}
            value={filters.city}
            onChange={update("city")}
          />
        </div>
        <select className="select" value={filters.serviceType} onChange={update("serviceType")}>
          <option value="">{t("browse.all_services")}</option>
          {SERVICE_TYPES.map((s) => (
            <option key={s} value={s}>
              {t(`service.${s}`)}
            </option>
          ))}
        </select>
        <input
          className="input"
          type="number"
          min="0"
          placeholder={t("browse.min_exp")}
          value={filters.minExperience}
          onChange={update("minExperience")}
        />
        <input
          className="input"
          type="number"
          min="0"
          placeholder={t("browse.max_rate")}
          value={filters.maxHourlyRate}
          onChange={update("maxHourlyRate")}
        />
        <button type="submit" className="btn btn-primary">
          {t("common.search")}
        </button>
      </form>

      {loading ? (
        <div className="center-loader">
          <Spinner size={26} />
        </div>
      ) : workers.length === 0 ? (
        <EmptyState
          icon={Users}
          title={t("browse.empty")}
          hint={t("browse.empty_hint")}
        />
      ) : (
        <motion.div className="worker-grid" layout>
          <AnimatePresence>
            {workers.map((w, i) => (
              <WorkerCard key={w.id} worker={w} index={i} onOpen={() => trackClick(w, { source: "search", position: i })} />
            ))}
          </AnimatePresence>
        </motion.div>
      )}
    </div>
  );
}
