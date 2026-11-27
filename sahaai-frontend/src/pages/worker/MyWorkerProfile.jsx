import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { X, ShieldCheck, Save, Sun, Sunset, Moon, CalendarDays } from "lucide-react";
import { api, extractErrorMessage, SERVICE_TYPES, WEEKDAYS, SLOT_PRESETS } from "../../lib/api";
import { useToast } from "../../context/ToastContext";
import { useI18n } from "../../i18n";
import Spinner from "../../components/Spinner";
import RatingStars from "../../components/RatingStars";
import { cx, formatTime } from "../../lib/utils";

const SLOT_ICONS = { morning: Sun, afternoon: Sunset, evening: Moon };
const SLOTS = Object.keys(SLOT_PRESETS);

const BLANK = {
  serviceType: "",
  skills: [],
  bio: "",
  experienceYears: "",
  hourlyRate: "",
  city: "",
  area: "",
  availability: {},
};

/** Normalises whatever is stored ({monday: true} / {monday: ["morning"]}) into slot lists. */
const toSlots = (availability) =>
  Object.fromEntries(
    WEEKDAYS.map((d) => {
      const v = availability?.[d];
      return [d, v === true ? [...SLOTS] : Array.isArray(v) ? v.filter((s) => SLOTS.includes(s)) : []];
    }),
  );

export default function MyWorkerProfile() {
  const toast = useToast();
  const { t } = useI18n();
  const [loading, setLoading] = useState(true);
  const [exists, setExists] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(BLANK);
  const [skillDraft, setSkillDraft] = useState("");
  const [live, setLive] = useState(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const { data } = await api.get("/workers/me/profile");
        if (cancelled) return;
        const p = data.data;
        setExists(true);
        setLive(p);
        setForm({
          serviceType: p.service_type,
          skills: p.skills || [],
          bio: p.bio || "",
          experienceYears: p.experience_years ?? "",
          hourlyRate: p.hourly_rate ?? "",
          city: p.city || "",
          area: p.area || "",
          availability: toSlots(p.availability),
        });
      } catch {
        if (!cancelled) {
          setExists(false);
          setForm((f) => ({ ...f, availability: toSlots({}) }));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const update = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const addSkill = (e) => {
    e.preventDefault();
    const value = skillDraft.trim();
    if (!value || form.skills.includes(value)) return;
    setForm((f) => ({ ...f, skills: [...f.skills, value] }));
    setSkillDraft("");
  };

  const removeSkill = (skill) => setForm((f) => ({ ...f, skills: f.skills.filter((s) => s !== skill) }));

  const toggleSlot = (day, slot) =>
    setForm((f) => {
      const cur = f.availability[day] || [];
      const next = cur.includes(slot) ? cur.filter((s) => s !== slot) : [...cur, slot];
      return { ...f, availability: { ...f.availability, [day]: next } };
    });

  const setWholeWeek = (slots) =>
    setForm((f) => ({ ...f, availability: Object.fromEntries(WEEKDAYS.map((d) => [d, [...slots]])) }));

  const submit = async (e) => {
    e.preventDefault();
    if (!form.serviceType) {
      toast.error(t("profile.pick_service"));
      return;
    }
    setSaving(true);
    const payload = {
      serviceType: form.serviceType,
      skills: form.skills,
      bio: form.bio || undefined,
      experienceYears: form.experienceYears === "" ? undefined : Number(form.experienceYears),
      hourlyRate: form.hourlyRate === "" ? undefined : Number(form.hourlyRate),
      city: form.city || undefined,
      area: form.area || undefined,
      // only days with at least one slot are sent; an empty week means "not stated"
      availability: Object.fromEntries(Object.entries(form.availability).filter(([, v]) => v.length)),
    };
    try {
      const { data } = exists
        ? await api.patch("/workers/profile", payload)
        : await api.post("/workers/profile", payload);
      setLive(data.data);
      setExists(true);
      toast.success(exists ? t("profile.updated") : t("profile.created"));
    } catch (error) {
      toast.error(extractErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="center-loader">
        <Spinner size={26} />
      </div>
    );
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{t("profile.title")}</h1>
          <p>{exists ? t("profile.sub_existing") : t("profile.sub_new")}</p>
        </div>
        {live && (
          <div className="row" style={{ gap: 14 }}>
            <RatingStars value={live.avg_rating || 0} size={14} />
            {live.is_verified && (
              <span className="badge badge-accepted">
                <ShieldCheck size={13} /> {t("common.verified")}
              </span>
            )}
          </div>
        )}
      </div>

      <motion.form
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        onSubmit={submit}
        className="card detail-card form-card"
        style={{ display: "flex", flexDirection: "column", gap: 18 }}
      >
        <div className="field">
          <label className="field-label">{t("profile.service")}</label>
          <div className="chip-select">
            {SERVICE_TYPES.map((s) => (
              <button
                type="button"
                key={s}
                className={`chip-option ${form.serviceType === s ? "chip-option-active" : ""}`}
                onClick={() => setForm((f) => ({ ...f, serviceType: s }))}
              >
                {t(`service.${s}`)}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label className="field-label">{t("profile.bio")}</label>
          <textarea className="textarea" placeholder={t("profile.bio_placeholder")} value={form.bio} onChange={update("bio")} />
          <span className="field-hint">{t("profile.bio_hint")}</span>
        </div>

        <div className="form-grid">
          <div className="field">
            <label className="field-label">{t("profile.experience")}</label>
            <input type="number" min="0" className="input" value={form.experienceYears} onChange={update("experienceYears")} />
          </div>
          <div className="field">
            <label className="field-label">{t("profile.rate")}</label>
            <input type="number" min="0" className="input" value={form.hourlyRate} onChange={update("hourlyRate")} />
          </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label className="field-label">{t("profile.city")}</label>
            <input className="input" placeholder="Pune" value={form.city} onChange={update("city")} />
          </div>
          <div className="field">
            <label className="field-label">{t("profile.area")}</label>
            <input className="input" placeholder="Baner" value={form.area} onChange={update("area")} />
          </div>
        </div>

        <div className="field">
          <label className="field-label">
            <CalendarDays size={14} style={{ verticalAlign: "-2px" }} /> {t("profile.availability")}
          </label>
          <span className="field-hint">{t("profile.availability_hint")}</span>
          <div className="avail-quick">
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setWholeWeek(SLOTS)}>
              {t("profile.avail_all")}
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setWholeWeek(["morning"])}>
              {t("profile.avail_mornings")}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setWholeWeek([])}>
              {t("profile.avail_clear")}
            </button>
          </div>
          <div className="avail-grid" role="table" aria-label={t("profile.availability")}>
            <div className="avail-corner" />
            {SLOTS.map((slot) => {
              const Icon = SLOT_ICONS[slot];
              return (
                <div key={slot} className="avail-slot-head" role="columnheader">
                  <Icon size={14} />
                  <span>{t(`slot.${slot}`)}</span>
                  <small>
                    {formatTime(SLOT_PRESETS[slot].start)}–{formatTime(SLOT_PRESETS[slot].end)}
                  </small>
                </div>
              );
            })}
            {WEEKDAYS.map((day) => (
              <div key={day} className="avail-row" role="row">
                <div className="avail-day" role="rowheader">
                  {t(`day.${day}`)}
                </div>
                {SLOTS.map((slot) => {
                  const on = form.availability[day]?.includes(slot);
                  return (
                    <button
                      type="button"
                      key={slot}
                      role="cell"
                      aria-pressed={on}
                      aria-label={`${t(`day.${day}`)} ${t(`slot.${slot}`)}`}
                      className={cx("avail-cell", on && "avail-cell-on")}
                      onClick={() => toggleSlot(day, slot)}
                    >
                      {on ? "✓" : ""}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        <div className="field">
          <label className="field-label">{t("profile.skills")}</label>
          <div className="skill-input-row">
            <input
              className="input"
              placeholder={t("profile.skills_placeholder")}
              value={skillDraft}
              onChange={(e) => setSkillDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") addSkill(e);
              }}
            />
            <button type="button" className="btn btn-outline" onClick={addSkill}>
              {t("profile.add")}
            </button>
          </div>
          {form.skills.length > 0 && (
            <div className="chip-select" style={{ marginTop: 10 }}>
              {form.skills.map((s) => (
                <span key={s} className="skill-tag">
                  {s}
                  <button type="button" onClick={() => removeSkill(s)} aria-label={t("profile.remove_skill", { skill: s })}>
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <button type="submit" className="btn btn-primary" disabled={saving} style={{ alignSelf: "flex-start" }}>
          <Save size={15} /> {saving ? t("common.saving") : exists ? t("profile.save") : t("profile.create")}
        </button>
      </motion.form>
    </div>
  );
}
