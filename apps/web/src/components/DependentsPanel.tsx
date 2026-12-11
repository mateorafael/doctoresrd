/**
 * Dependientes (menores de 18) — shared by the patient profile (guardian patient) and the
 * doctor's patient view. The API enforces everything again: age < 18 on the Dominican
 * calendar, optional cédula (format, check digit, unique), and that "Migrar a cuenta común"
 * is refused before the 18th birthday. The migrate button only exists once the person is 18+.
 */
import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { fileToBase64 } from "../api/emr";
import { useI18n } from "../i18n/context";
import { drTodayKey } from "../utils/drTime";
import { formatDate } from "../utils/formatTime";
import {
  cedulaCheckDigitOk,
  isDependentAge,
  normalizeCedula,
  type CreateDependentInput,
  type DependentSummary,
  type MigrateDependentInput,
  type MigrateDependentResult,
} from "../utils/emr";
import { InsuranceFields, draftsToPolicies, type InsuranceDraft } from "./InsuranceEditor";
import { StatusMessage } from "./StatusMessage";

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;

/** Client-side mirror of the API rules (the API validates again). Returns an error key or null. */
export function validateDependentForm(f: { name: string; birthDate: string; cedula: string }, now: Date = new Date()): "createPatientNameInvalid" | "createPatientBirthRequired" | "dependentsMinorOnly" | "cedulaInvalid" | "createPatientCheckDigit" | null {
  if (f.name.trim().replace(/\s+/g, " ").length < 3) return "createPatientNameInvalid";
  if (!f.birthDate) return "createPatientBirthRequired";
  if (!isDependentAge(f.birthDate, now)) return "dependentsMinorOnly";
  if (f.cedula.trim()) {
    const digits = normalizeCedula(f.cedula);
    if (!digits) return "cedulaInvalid";
    if (!cedulaCheckDigitOk(digits)) return "createPatientCheckDigit";
  }
  return null;
}

/** Form to add a dependent under 18. */
export function CreateDependentForm({
  create,
  onCreated,
  onCancel,
}: {
  create: (input: CreateDependentInput) => Promise<DependentSummary>;
  onCreated: (d: DependentSummary) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [f, setF] = useState({ name: "", birthDate: "", cedula: "" });
  const [ins, setIns] = useState<InsuranceDraft[]>([]);
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));

  function onPhoto(e: ChangeEvent<HTMLInputElement>) {
    setError(null);
    const file = e.target.files?.[0] ?? null;
    if (file && file.size > MAX_PHOTO_BYTES) {
      e.target.value = "";
      setPhoto(null);
      return setError(t("createPatientPhotoTooLarge"));
    }
    if (file && !PHOTO_TYPES.includes(file.type)) {
      e.target.value = "";
      setPhoto(null);
      return setError(t("createPatientPhotoType"));
    }
    setPhoto(file);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const bad = validateDependentForm(f);
    if (bad) return setError(t(bad));
    const insR = draftsToPolicies(ins);
    if (!insR.ok) return setError(insR.error);
    setBusy(true);
    try {
      const d = await create({
        insurances: insR.value,
        name: f.name.trim(),
        birthDate: f.birthDate,
        cedula: f.cedula.trim() || null,
        photoBase64: photo ? await fileToBase64(photo) : null,
      });
      onCreated(d);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  const today = drTodayKey();
  return (
    <form className="card stack-form" onSubmit={onSubmit} noValidate aria-label={t("dependentsFormTitle")} data-testid="create-dependent">
      <h3 className="section-title">{t("dependentsFormTitle")}</h3>
      <label>
        {t("dependentsName")}
        <input maxLength={120} autoComplete="off" value={f.name} onChange={set("name")} required />
      </label>
      <label>
        {t("dependentsBirth")}
        <input type="date" max={today} min="1900-01-01" value={f.birthDate} onChange={set("birthDate")} required />
      </label>
      <label>
        {t("dependentsCedula")}
        <input inputMode="numeric" maxLength={13} autoComplete="off" value={f.cedula} onChange={set("cedula")} placeholder="001-1234567-8" />
        <span className="muted small">{t("dependentsCedulaHint")}</span>
      </label>
      <label>
        {t("dependentsPhoto")}
        <input type="file" accept={PHOTO_TYPES.join(",")} onChange={onPhoto} />
      </label>
      <h4 className="section-title">{t("insuranceFormHelp")}</h4>
      <InsuranceFields value={ins} onChange={setIns} disabled={busy} />
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? t("loading") : t("dependentsSave")}
        </button>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={onCancel}>
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}

/** "Migrar a cuenta común": cédula + email → claim code (shown once). Only rendered for 18+. */
export function MigrateDependentForm({
  name,
  migrate,
  onDone,
  onCancel,
}: {
  name: string;
  migrate: (input: MigrateDependentInput) => Promise<MigrateDependentResult>;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [f, setF] = useState({ cedula: "", email: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MigrateDependentResult | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const digits = normalizeCedula(f.cedula);
    if (!digits) return setError(t("cedulaInvalid"));
    if (!cedulaCheckDigitOk(digits)) return setError(t("createPatientCheckDigit"));
    if (!EMAIL_RE.test(f.email.trim())) return setError(t("dependentsMigrateEmailInvalid"));
    setBusy(true);
    try {
      setResult(await migrate({ cedula: f.cedula, email: f.email.trim() }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <section className="card recovery-code" data-testid="migrate-dependent-done">
        <StatusMessage kind="success">{t("dependentsMigrateDone").replace("{name}", result.patientName)}</StatusMessage>
        <p className="muted small">{t("dependentsMigrateCode")}</p>
        <p className="recovery-slip__code" data-testid="migrate-code">
          {result.code}
        </p>
        <p className="small">
          {t("cedula")}: {result.cedula} · {t("email")}: {result.email}
        </p>
        <button type="button" className="btn btn-primary btn-small" onClick={onDone}>
          {t("dependentsMigrateOk")}
        </button>
      </section>
    );
  }
  return (
    <form className="card stack-form" onSubmit={onSubmit} noValidate aria-label={t("dependentsMigrateTitle")} data-testid="migrate-dependent">
      <h3 className="section-title">
        {t("dependentsMigrateTitle")} — {name}
      </h3>
      <p className="muted small">{t("dependentsMigrateHelp")}</p>
      <label>
        {t("cedula")}
        <input inputMode="numeric" maxLength={13} autoComplete="off" value={f.cedula} onChange={(e) => setF({ ...f, cedula: e.target.value })} required />
      </label>
      <label>
        {t("dependentsMigrateEmail")}
        <input type="email" maxLength={254} autoComplete="off" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required />
      </label>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? t("loading") : t("dependentsMigrateSubmit")}
        </button>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={onCancel}>
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}

/** List of dependents (migration button only once they turn 18). */
export function DependentsList({
  items,
  onOpen,
  onMigrate,
}: {
  items: DependentSummary[];
  onOpen: (d: DependentSummary) => void;
  /** Provided only where the viewer may migrate (guardian patient). The button also needs canMigrate (18+). */
  onMigrate?: (d: DependentSummary) => void;
}) {
  const { t, lang } = useI18n();
  if (items.length === 0) return <p className="muted">{t("dependentsEmpty")}</p>;
  return (
    <ul className="emr-history dependents-list">
      {items.map((d) => (
        <li key={d.id} data-dependent-id={d.id}>
          <span className="emr-avatar" aria-hidden>
            {d.photoUrl ? <img src={d.photoUrl} alt="" /> : d.name.slice(0, 1)}
          </span>
          <span className="emr-history__main">
            <strong>{d.name}</strong> <span className="badge">{t("dependentsBadge")}</span>
            <span className="muted small">
              {[
                d.age !== null ? t("dependentsAgeYears").replace("{n}", String(d.age)) : null,
                d.birthDate ? formatDate(d.birthDate, lang) : null,
                d.cedula || t("dependentsNoCedula"),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
          <button type="button" className="btn btn-secondary btn-small" onClick={() => onOpen(d)}>
            {t("dependentsViewRecord")}
          </button>
          {onMigrate && d.canMigrate && (
            <button type="button" className="btn btn-primary btn-small" data-testid="migrate-button" onClick={() => onMigrate(d)}>
              {t("dependentsMigrate")}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The "Dependientes" card: list + add + migrate. `onOpen` shows the record. */
export function DependentsPanel({
  load,
  create,
  migrate,
  onOpen,
  addLabel,
  title,
}: {
  load: () => Promise<DependentSummary[]>;
  create: (input: CreateDependentInput) => Promise<DependentSummary>;
  /** Guardian patient only. */
  migrate?: (id: string, input: MigrateDependentInput) => Promise<MigrateDependentResult>;
  onOpen: (d: DependentSummary) => void;
  addLabel?: string;
  title?: string;
}) {
  const { t } = useI18n();
  const [items, setItems] = useState<DependentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [saved, setSaved] = useState(false);
  const [migrating, setMigrating] = useState<DependentSummary | null>(null);

  const refresh = () =>
    load()
      .then(setItems)
      .catch((err) => setError(err instanceof ApiError ? err.message : t("errorGeneric")));
  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section className="card dependents" aria-labelledby="dependientes" data-testid="dependents">
      <h2 id="dependientes" className="section-title">
        {title ?? t("dependentsTitle")}
      </h2>
      <p className="muted small">{t("dependentsHelp")}</p>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {saved && <StatusMessage kind="success">{t("dependentsSaved")}</StatusMessage>}
      {!items && !error && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
      {items && !migrating && (
        <DependentsList items={items} onOpen={onOpen} onMigrate={migrate ? (d) => setMigrating(d) : undefined} />
      )}
      {migrating && migrate && (
        <MigrateDependentForm
          name={migrating.name}
          migrate={(input) => migrate(migrating.id, input)}
          onCancel={() => setMigrating(null)}
          onDone={() => {
            setMigrating(null);
            void refresh();
          }}
        />
      )}
      {!adding && !migrating && (
        <button type="button" className="btn btn-secondary" onClick={() => { setAdding(true); setSaved(false); }}>
          + {addLabel ?? t("dependentsAdd")}
        </button>
      )}
      {adding && (
        <CreateDependentForm
          create={create}
          onCancel={() => setAdding(false)}
          onCreated={() => {
            setAdding(false);
            setSaved(true);
            void refresh();
          }}
        />
      )}
    </section>
  );
}
