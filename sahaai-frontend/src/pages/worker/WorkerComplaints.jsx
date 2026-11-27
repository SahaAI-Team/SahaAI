import { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { api, extractErrorMessage } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { useI18n } from "../../i18n";
import StatusBadge from "../../components/StatusBadge";
import EmptyState from "../../components/EmptyState";
import Spinner from "../../components/Spinner";
import { formatDateTime } from "../../lib/utils";

export default function WorkerComplaints() {
  const { user } = useAuth();
  const toast = useToast();
  const { t } = useI18n();
  const [complaints, setComplaints] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const { data } = await api.get(`/complaints/worker/${user.id}`);
        if (!cancelled) setComplaints(data.data);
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
  }, [user.id]);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{t("complaints.worker_title")}</h1>
          <p>{t("complaints.worker_sub")}</p>
        </div>
      </div>

      {loading ? (
        <div className="center-loader">
          <Spinner size={26} />
        </div>
      ) : complaints.length === 0 ? (
        <EmptyState icon={ShieldAlert} title={t("complaints.empty")} hint={t("complaints.worker_empty_hint")} />
      ) : (
        <div>
          {complaints.map((c) => (
            <div key={c.id} className="complaint-item">
              <div className="complaint-item-head">
                <StatusBadge status={c.status} />
              </div>
              <p>{c.description}</p>
              <span className="complaint-item-date">{t("complaints.filed_on", { date: formatDateTime(c.created_at) })}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
