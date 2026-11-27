import { useEffect, useState } from "react";
import { Star } from "lucide-react";
import { api, extractErrorMessage } from "../../lib/api";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { useI18n } from "../../i18n";
import RatingStars from "../../components/RatingStars";
import EmptyState from "../../components/EmptyState";
import Spinner from "../../components/Spinner";
import { formatDate } from "../../lib/utils";

export default function MyReviews() {
  const { user } = useAuth();
  const toast = useToast();
  const { t } = useI18n();
  const [reviews, setReviews] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const { data } = await api.get(`/reviews/worker/${user.id}`);
        if (!cancelled) setReviews(data.data);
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

  const average = reviews.length
    ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length
    : 0;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{t("reviews.title")}</h1>
          <p>{t("reviews.sub")}</p>
        </div>
        {reviews.length > 0 && <RatingStars value={average} size={17} />}
      </div>

      {loading ? (
        <div className="center-loader">
          <Spinner size={26} />
        </div>
      ) : reviews.length === 0 ? (
        <EmptyState icon={Star} title={t("reviews.empty")} hint={t("reviews.empty_hint")} />
      ) : (
        <div>
          {reviews.map((r) => (
            <div key={r.id} className="review-item">
              <div className="review-item-head">
                <RatingStars value={r.rating} size={13} showValue={false} />
                <span style={{ fontSize: 11.5, color: "var(--ink-2)" }}>{formatDate(r.created_at)}</span>
              </div>
              {r.comment ? <p>{r.comment}</p> : <p style={{ color: "var(--ink-2)" }}>{t("reviews.no_comment")}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
