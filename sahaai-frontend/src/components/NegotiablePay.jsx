import { AnimatePresence, motion } from "framer-motion";
import { Handshake, Minus, Plus, Undo2 } from "lucide-react";
import { useI18n } from "../i18n";
import { cx, rupees } from "../lib/utils";

/** The worker's own price for a pay type (from suggestPay in PayTermsFields). */
export const listedFor = (suggestion, payType) =>
  payType === "monthly" ? suggestion?.monthly ?? null : payType === "hourly" ? suggestion?.hourly ?? null : suggestion?.perVisit ?? null;

/** What the household will actually send: the worker's price, or their counter-offer. */
export const offeredFor = (value, listed) =>
  value.negotiating && value.offer !== "" && Number(value.offer) > 0 ? Number(value.offer) : listed;

/**
 * Salary on the booking form. The amount is the WORKER's price (from the rate on their profile);
 * the household can only choose how it's paid (per visit / monthly) or tap "Negotiate" to offer
 * a different amount, which the worker then accepts (booked at that amount) or rejects.
 * value: { payType, paidLeaves, negotiating, offer }
 */
export default function NegotiablePay({ value, onChange, types, suggestion, workerName }) {
  const { t } = useI18n();
  const set = (patch) => onChange({ ...value, ...patch });
  const listed = listedFor(suggestion, value.payType);
  const negotiating = value.negotiating || listed == null; // no price set: the household must offer one
  const offer = value.offer === "" ? null : Number(value.offer);
  const step = listed ? Math.max(10, Math.round((listed * 0.05) / 10) * 10) : 50;
  const nudge = (dir) => {
    const base = offer ?? listed ?? 0;
    set({ negotiating: true, offer: String(Math.max(step, base + dir * step)) });
  };
  const diff = listed != null && offer != null ? offer - listed : 0;

  return (
    <div className="nego">
      {types.length > 1 && (
        <div className="chip-select">
          {types.map((type) => (
            <button
              type="button"
              key={type}
              className={cx("chip-option", value.payType === type && "chip-option-active")}
              onClick={() => set({ payType: type, offer: "", negotiating: false })}
            >
              {t(`pay.type_${type}`)}
            </button>
          ))}
        </div>
      )}

      <div className={cx("nego-price", negotiating && listed != null && diff !== 0 && "nego-price-struck")}>
        <span>{t("nego.worker_price", { name: workerName })}</span>
        <strong>{listed != null ? t(`pay.terms_${value.payType}`, { amount: rupees(listed) }) : t("nego.no_price")}</strong>
      </div>

      {value.payType === "monthly" && (
        <div className="field">
          <label className="field-label">{t("pay.paid_leaves")}</label>
          <input
            type="number"
            className="input"
            min="0"
            max="10"
            step="1"
            value={value.paidLeaves}
            onChange={(e) => set({ paidLeaves: e.target.value })}
          />
        </div>
      )}

      <AnimatePresence initial={false} mode="wait">
        {!negotiating ? (
          <motion.button
            key="open"
            type="button"
            className="nego-toggle"
            onClick={() => set({ negotiating: true, offer: listed != null ? String(listed) : "" })}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <Handshake size={16} /> {t("nego.negotiate")}
          </motion.button>
        ) : (
          <motion.div
            key="box"
            className="nego-box"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.22 }}
          >
            <label className="field-label">{t("nego.your_offer")}</label>
            <div className="nego-stepper">
              <button type="button" onClick={() => nudge(-1)} aria-label={t("nego.less_btn")}>
                <Minus size={18} />
              </button>
              <div className="input-prefix">
                <span>₹</span>
                <input
                  type="number"
                  className="input"
                  min="1"
                  step="1"
                  inputMode="numeric"
                  required={listed == null}
                  placeholder={listed != null ? String(listed) : ""}
                  value={value.offer}
                  onChange={(e) => set({ negotiating: true, offer: e.target.value })}
                />
              </div>
              <button type="button" onClick={() => nudge(1)} aria-label={t("nego.more_btn")}>
                <Plus size={18} />
              </button>
            </div>
            {diff !== 0 && (
              <span className={cx("nego-diff", diff < 0 ? "nego-diff-less" : "nego-diff-more")}>
                {diff < 0 ? t("nego.less", { amount: rupees(-diff) }) : t("nego.more", { amount: rupees(diff) })}
              </span>
            )}
            <span className="field-hint">{t("nego.hint", { name: workerName })}</span>
            {listed != null && (
              <button type="button" className="nego-reset" onClick={() => set({ negotiating: false, offer: "" })}>
                <Undo2 size={14} /> {t("nego.use_price", { amount: rupees(listed) })}
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
