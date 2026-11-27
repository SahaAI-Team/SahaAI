import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import {
  Wallet,
  Plus,
  Lock,
  ArrowDownToLine,
  Landmark,
  Smartphone,
  ShieldCheck,
  ChevronRight,
  Pencil,
  Zap,
} from "lucide-react";
import { api, extractErrorMessage } from "../lib/api";
import { topUpWallet } from "../lib/razorpay";
import { useToast } from "../context/ToastContext";
import { useI18n } from "../i18n";
import { cx, formatDateTime, rupees } from "../lib/utils";
import Spinner from "./Spinner";

export const WALLET_CHANGED_EVENT = "sahaai:wallet-changed";
export const notifyWalletChanged = () => window.dispatchEvent(new Event(WALLET_CHANGED_EVENT));

/** Loads GET /wallet and reloads whenever a payment anywhere in the app changes it. */
export function useWallet(enabled = true) {
  const [wallet, setWallet] = useState(null);
  const [loading, setLoading] = useState(enabled);
  const load = useCallback(async () => {
    if (!enabled) return;
    try {
      const { data } = await api.get("/wallet");
      setWallet(data.data);
    } catch {
      setWallet(null);
    } finally {
      setLoading(false);
    }
  }, [enabled]);
  useEffect(() => {
    load();
    window.addEventListener(WALLET_CHANGED_EVENT, load);
    return () => window.removeEventListener(WALLET_CHANGED_EVENT, load);
  }, [load]);
  return { wallet, loading, reload: load, setWallet };
}

const QUICK_AMOUNTS = [500, 1000, 2000, 5000];

export default function WalletPanel({ role }) {
  const { wallet, loading, reload, setWallet } = useWallet(true);
  if (loading) {
    return (
      <div className="card wallet-card center-loader" style={{ minHeight: 140 }}>
        <Spinner size={22} />
      </div>
    );
  }
  if (!wallet) return null;
  return role === "worker" ? (
    <WorkerWallet wallet={wallet} setWallet={setWallet} reload={reload} />
  ) : (
    <HouseholdWallet wallet={wallet} reload={reload} />
  );
}

/* ---------------- household ---------------- */

function HouseholdWallet({ wallet, reload }) {
  const { t } = useI18n();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);

  const addMoney = async (value) => {
    const n = Math.ceil(Number(value));
    if (!(n >= 1)) return toast.error(t("wallet.amount_invalid"));
    setBusy(true);
    try {
      await topUpWallet({ amount: n, labels: { closed: t("pay.closed") } });
      toast.success(t("wallet.added", { amount: rupees(n) }));
      setAdding(false);
      setAmount("");
      notifyWalletChanged();
    } catch (error) {
      if (!error.dismissed) toast.error(extractErrorMessage(error));
      reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.div className="card wallet-card" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
      <div className="wallet-top">
        <div className="wallet-icon">
          <Wallet size={20} />
        </div>
        <div className="wallet-balance">
          <span>{t("wallet.title")}</span>
          <strong>{rupees(wallet.balance)}</strong>
          {wallet.held > 0 && (
            <em>
              <Lock size={12} /> {t("wallet.held_line", { amount: rupees(wallet.held) })}
            </em>
          )}
        </div>
        {!adding && (
          <button className="btn btn-primary btn-sm wallet-add" onClick={() => setAdding(true)}>
            <Plus size={15} /> {t("wallet.add_money")}
          </button>
        )}
      </div>

      {adding && (
        <form
          className="wallet-form"
          onSubmit={(e) => {
            e.preventDefault();
            addMoney(amount);
          }}
        >
          <div className="wallet-chips">
            {QUICK_AMOUNTS.map((a) => (
              <button
                type="button"
                key={a}
                className={cx("chip-option", Number(amount) === a && "chip-option-active")}
                onClick={() => setAmount(String(a))}
              >
                {rupees(a)}
              </button>
            ))}
          </div>
          <div className="wallet-form-row">
            <input
              className="input"
              type="number"
              inputMode="numeric"
              min="1"
              placeholder={t("wallet.amount_placeholder")}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              autoFocus
            />
            <button className="btn btn-primary" disabled={busy || !(Number(amount) >= 1)}>
              {busy
                ? t("pay.opening")
                : t("wallet.add_amount", { amount: Number(amount) >= 1 ? rupees(Math.ceil(Number(amount))) : "" })}
            </button>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdding(false)}>
            {t("common.cancel")}
          </button>
        </form>
      )}

      <p className="wallet-hint">
        <ShieldCheck size={14} />{" "}
        {t("wallet.deposit_explainer", { pct: wallet.deposit_percent, days: wallet.deposit_grace_days })}
      </p>

      {wallet.deposits.length > 0 && (
        <div className="wallet-section">
          <strong>{t("wallet.deposits_title")}</strong>
          <ul className="wallet-list">
            {wallet.deposits.map((d) => (
              <li key={d.booking_id}>
                <Link to={`/app/bookings/${d.booking_id}`} className="wallet-row-link">
                  <Lock size={14} />
                  <span className="wallet-row-main">
                    {d.worker_name || "—"} · {t(`service.${d.service_type}`)}
                    <small>{t(`status.${d.status}`)}</small>
                  </span>
                  <span className="wallet-amt">{rupees(d.amount)}</span>
                  <ChevronRight size={15} />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Activity entries={wallet.entries} />
    </motion.div>
  );
}

/* ---------------- worker ---------------- */

function WorkerWallet({ wallet, setWallet, reload }) {
  const { t } = useI18n();
  const toast = useToast();
  const [editing, setEditing] = useState(!wallet.payout_method);
  const [busy, setBusy] = useState(false);
  const off = wallet.payout_mode === "off";

  const withdraw = async () => {
    setBusy(true);
    try {
      const { data } = await api.post("/wallet/withdraw", {});
      setWallet(data.data.wallet);
      toast.success(data.message);
    } catch (error) {
      toast.error(extractErrorMessage(error));
      reload();
    } finally {
      setBusy(false);
    }
  };

  const toggleAuto = async () => {
    try {
      const { data } = await api.patch("/wallet/settings", { auto_payout: !wallet.auto_payout });
      setWallet(data.data);
    } catch (error) {
      toast.error(extractErrorMessage(error));
    }
  };

  return (
    <motion.div className="card wallet-card" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
      <div className="wallet-top">
        <div className="wallet-icon">
          <Wallet size={20} />
        </div>
        <div className="wallet-balance">
          <span>{t("wallet.worker_balance")}</span>
          <strong>{rupees(wallet.balance)}</strong>
          <em>{t("wallet.commission_line", { pct: wallet.commission_percent })}</em>
        </div>
        <button
          className="btn btn-primary btn-sm wallet-add"
          disabled={busy || off || !wallet.payout_method || wallet.balance < 1}
          onClick={withdraw}
        >
          <ArrowDownToLine size={15} /> {busy ? t("common.sending") : t("wallet.withdraw")}
        </button>
      </div>

      {wallet.payout_mode === "simulated" && (
        <p className="wallet-hint wallet-hint-test">
          <ShieldCheck size={14} /> {t("wallet.simulated_hint")}
        </p>
      )}
      {off && <p className="wallet-hint">{t("wallet.payouts_off")}</p>}

      <div className="wallet-section">
        <div className="wallet-section-head">
          <strong>{t("wallet.payout_account")}</strong>
          {wallet.payout_method && !editing && (
            <button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>
              <Pencil size={13} /> {t("wallet.change")}
            </button>
          )}
        </div>
        {editing ? (
          <PayoutMethodForm
            current={wallet.payout_method}
            onCancel={wallet.payout_method ? () => setEditing(false) : null}
            onSaved={(w) => {
              setWallet(w);
              setEditing(false);
              toast.success(t("wallet.account_saved"));
              setTimeout(reload, 1500); // an automatic payout may have just gone out
            }}
          />
        ) : (
          <div className="payout-method">
            {wallet.payout_method.type === "upi" ? <Smartphone size={16} /> : <Landmark size={16} />}
            <span>{wallet.payout_method.label}</span>
          </div>
        )}
        <label className="wallet-toggle">
          <input type="checkbox" checked={wallet.auto_payout} onChange={toggleAuto} />
          <span className="wallet-toggle-track" aria-hidden="true" />
          <span>
            <Zap size={13} /> {t("wallet.auto_payout")}
          </span>
        </label>
      </div>

      {wallet.payouts.length > 0 && (
        <div className="wallet-section">
          <strong>{t("wallet.payouts_title")}</strong>
          <ul className="wallet-list">
            {wallet.payouts.map((p) => (
              <li key={p.id} className="wallet-entry">
                <span className="wallet-row-main">
                  {p.destination}
                  <small>
                    {formatDateTime(p.processed_at || p.created_at)}
                    {p.trigger === "auto" ? ` · ${t("wallet.auto")}` : ""}
                    {p.utr ? ` · UTR ${p.utr}` : ""}
                    {p.failure_reason ? ` · ${p.failure_reason}` : ""}
                  </small>
                </span>
                <span className="wallet-amt">{rupees(p.amount)}</span>
                <span className={cx("pay-status", `payout-${p.status}`)}>{t(`wallet.payout_${p.status}`)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Activity entries={wallet.entries} />
    </motion.div>
  );
}

function PayoutMethodForm({ current, onCancel, onSaved }) {
  const { t } = useI18n();
  const toast = useToast();
  const [type, setType] = useState(current?.type ?? "upi");
  const [form, setForm] = useState({
    vpa: current?.vpa ?? "",
    holder_name: current?.holder_name ?? "",
    account_number: "",
    ifsc: current?.ifsc ?? "",
  });
  const [busy, setBusy] = useState(false);
  const update = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body =
        type === "upi"
          ? { type, vpa: form.vpa.trim() }
          : { type, holder_name: form.holder_name, account_number: form.account_number, ifsc: form.ifsc };
      const { data } = await api.put("/wallet/payout-method", body);
      onSaved(data.data);
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="wallet-form" onSubmit={save}>
      <div className="seg" role="tablist">
        <button
          type="button"
          className={cx("seg-btn", type === "upi" && "seg-btn-active")}
          onClick={() => setType("upi")}
        >
          <Smartphone size={14} /> {t("wallet.upi")}
        </button>
        <button
          type="button"
          className={cx("seg-btn", type === "bank" && "seg-btn-active")}
          onClick={() => setType("bank")}
        >
          <Landmark size={14} /> {t("wallet.bank")}
        </button>
      </div>
      {type === "upi" ? (
        <input
          className="input"
          placeholder={t("wallet.upi_placeholder")}
          value={form.vpa}
          onChange={update("vpa")}
          autoCapitalize="none"
          autoCorrect="off"
          required
        />
      ) : (
        <>
          <input
            className="input"
            placeholder={t("wallet.holder_placeholder")}
            value={form.holder_name}
            onChange={update("holder_name")}
            required
          />
          <input
            className="input"
            inputMode="numeric"
            placeholder={t("wallet.account_placeholder")}
            value={form.account_number}
            onChange={update("account_number")}
            required
          />
          <input
            className="input"
            placeholder={t("wallet.ifsc_placeholder")}
            value={form.ifsc}
            onChange={(e) => setForm((f) => ({ ...f, ifsc: e.target.value.toUpperCase() }))}
            required
          />
        </>
      )}
      <div className="wallet-form-row">
        {onCancel && (
          <button type="button" className="btn btn-outline" onClick={onCancel}>
            {t("common.cancel")}
          </button>
        )}
        <button className="btn btn-primary" disabled={busy}>
          {busy ? t("common.saving") : t("wallet.save_account")}
        </button>
      </div>
    </form>
  );
}

/* ---------------- shared ---------------- */

function Activity({ entries }) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  if (!entries.length) return null;
  const shown = all ? entries : entries.slice(0, 5);
  return (
    <div className="wallet-section">
      <strong>{t("wallet.activity")}</strong>
      <ul className="wallet-list">
        {shown.map((e) => {
          const value = e.amount !== 0 ? e.amount : -e.held; // deposit_apply only changes the held amount
          return (
            <li key={e.id} className="wallet-entry">
              <span className="wallet-row-main">
                {t(`wallet.entry_${e.type}`)}
                <small>
                  {formatDateTime(e.created_at)}
                  {e.note ? ` · ${e.note}` : ""}
                </small>
              </span>
              <span className={cx("wallet-amt", value > 0 ? "wallet-plus" : value < 0 && "wallet-minus")}>
                {value > 0 ? "+" : value < 0 ? "−" : ""}
                {rupees(Math.abs(value))}
              </span>
            </li>
          );
        })}
      </ul>
      {entries.length > 5 && (
        <button className="btn btn-ghost btn-sm" onClick={() => setAll((v) => !v)}>
          {all ? t("wallet.show_less") : t("wallet.show_all", { n: entries.length })}
        </button>
      )}
    </div>
  );
}
