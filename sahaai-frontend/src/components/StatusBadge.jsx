import { cx } from "../lib/utils";
import { useI18n } from "../i18n";

export default function StatusBadge({ status }) {
  const { t } = useI18n();
  const key = `status.${status}`;
  const label = t(key);
  return (
    <span className={cx("badge", `badge-${status}`)}>
      <span className="badge-dot" />
      {label === key ? status : label}
    </span>
  );
}
