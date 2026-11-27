import { Star } from "lucide-react";
import { useI18n } from "../i18n";

export default function RatingStars({ value = 0, size = 14, showValue = true }) {
  const { t } = useI18n();
  const rounded = Math.round(value * 2) / 2;
  return (
    <span className="rating-stars">
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          size={size}
          strokeWidth={1.6}
          fill={n <= rounded ? "currentColor" : "none"}
          className={n <= rounded ? "star-filled" : "star-empty"}
        />
      ))}
      {showValue && <span className="rating-value">{value ? value.toFixed(1) : t("rating.new")}</span>}
    </span>
  );
}
