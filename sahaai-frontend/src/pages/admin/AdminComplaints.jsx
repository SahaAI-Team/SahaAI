import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { ShieldAlert, Search, Siren } from "lucide-react";
import { api, extractErrorMessage } from "../../lib/api";
import { useToast } from "../../context/ToastContext";
import { useI18n } from "../../i18n";
import StatusBadge from "../../components/StatusBadge";
import EmptyState from "../../components/EmptyState";
import Spinner from "../../components/Spinner";
import { cx, formatDateTime } from "../../lib/utils";

const STATUSES = ["open", "reviewing", "resolved"];

/**
 * Priority queue: complaints the trust & safety model scored as safety/theft issues
 * (priority "urgent") come first. Category, severity and summary are filled in
 * automatically a moment after a complaint is filed.
 */
export default function AdminComplaints() {
  const toast = useToast();
  const { t } = useI18n();
  const [complaints, setComplaints] = useState(null);
  const [statusFilter, setStatusFilter] = useState("");
  const [query, setQuery] = useState("");
  const [updatingId, setUpdatingId] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setComplaints(null);
    api
      .get("/complaints", { params: statusFilter ? { status: statusFilter } : {} })
      .then(({ data }) => !cancelled && setComplaints(data.data))
      .catch((error) => {
        toast.error(extractErrorMessage(error));
        if (!cancelled) setComplaints([]);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !complaints) return complaints;
    return complaints.filter(
      (c) =>
        c.worker_id === q ||
        c.worker_name?.toLowerCase().includes(q) ||
        c.description?.toLowerCase().includes(q) ||
        c.category?.includes(q),
    );
  }, [complaints, query]);

  const changeStatus = async (id, status) => {
    setUpdatingId(id);
    try {
      const { data } = await api.patch(`/complaints/${id}/status`, { status });
      setComplaints((prev) => prev.map((c) => (c.id === id ? { ...c, ...data.data, worker_name: c.worker_name } : c)));
      toast.success(t("common.saved"));
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setUpdatingId(null);
    }
  };

  const urgent = complaints?.filter((c) => c.priority === "urgent" && c.status !== "resolved").length ?? 0;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{t("admin.title")}</h1>
          <p>{t("admin.sub")}</p>
        </div>
        {urgent > 0 && (
          <span className="badge badge-rejected">
            <Siren size={13} /> {t("admin.urgent_count", { n: urgent })}
          </span>
        )}
      </div>

      <div className="filter-bar">
        <div className="filter-bar-search">
          <Search size={15} />
          <input className="input" placeholder={t("admin.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <select className="select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">{t("admin.all_statuses")}</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </select>
      </div>

      {shown === null ? (
        <div className="center-loader">
          <Spinner size={26} />
        </div>
      ) : shown.length === 0 ? (
        <EmptyState icon={ShieldAlert} title={t("complaints.empty")} hint={t("admin.empty_hint")} />
      ) : (
        <div>
          {shown.map((c, i) => (
            <motion.div
              key={c.id}
              className={cx("complaint-item", c.priority === "urgent" && c.status !== "resolved" && "complaint-urgent")}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: Math.min(i, 10) * 0.03, duration: 0.25 }}
            >
              <div className="complaint-item-head">
                <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                  <StatusBadge status={c.status} />
                  {c.priority && <span className={`priority-chip priority-${c.priority}`}>{t(`priority.${c.priority}`)}</span>}
                  {c.category && <span className="category-chip">{t(`category.${c.category}`)}</span>}
                  {typeof c.severity === "number" && (
                    <span className="severity-meter" title={t("admin.severity")}>
                      <i style={{ width: `${Math.round(c.severity * 100)}%` }} />
                    </span>
                  )}
                </div>
                <select
                  className="select"
                  style={{ width: "auto", minWidth: 130, padding: "7px 11px", fontSize: 12.5 }}
                  value={c.status}
                  disabled={updatingId === c.id}
                  onChange={(e) => changeStatus(c.id, e.target.value)}
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {t(`status.${s}`)}
                    </option>
                  ))}
                </select>
              </div>
              {c.worker_name && (
                <p className="complaint-worker">
                  {t("role.worker")}: <strong>{c.worker_name}</strong>
                </p>
              )}
              <p>{c.description}</p>
              {c.analysis_summary && <p className="complaint-summary">{c.analysis_summary}</p>}
              <span className="complaint-item-date">{t("complaints.filed_on", { date: formatDateTime(c.created_at) })}</span>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}
