import { useEffect, useState } from "react";
import { MessageSquareWarning } from "lucide-react";
import { api, extractErrorMessage } from "../../lib/api";
import { useToast } from "../../context/ToastContext";
import { useI18n } from "../../i18n";
import StatusBadge from "../../components/StatusBadge";
import EmptyState from "../../components/EmptyState";
import Spinner from "../../components/Spinner";
import { formatDateTime } from "../../lib/utils";

export default function HouseholdComplaints() {
  const toast = useToast();
  const { t } = useI18n();
  const [complaints, setComplaints] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const { data } = await api.get("/complaints/my");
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
  }, []);

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{t("complaints.household_title")}</h1>
          <p>{t("complaints.household_sub")}</p>
        </div>
      </div>

      {loading ? (
        <div className="center-loader">
          <Spinner size={26} />
        </div>
      ) : complaints.length === 0 ? (
        <EmptyState
          icon={MessageSquareWarning}
          title={t("complaints.empty")}
          hint={t("complaints.household_empty_hint")}
        />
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
