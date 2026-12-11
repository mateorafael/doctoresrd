/**
 * Seguro médico (ARS): up to two policies — principal and secundario. Three pieces:
 *  - InsuranceFields: the controlled form rows (also used when creating a patient / dependent);
 *  - PatientInsurance: read-only summary for the patient header (+ "Editar" when `save` is given);
 *  - helpers to turn drafts into the API payload (validated with the same shared normalizer).
 */
import { useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { useI18n } from "../i18n/context";
import {
  INSURANCE_LIMITS,
  INSURANCE_MAX_POLICIES,
  INSURER_OTHER,
  INSURERS,
  insuranceExpired,
  insurancePriorityLabel,
  normalizeInsurances,
  type InsurancePolicy,
} from "../utils/insurance";
import { StatusMessage } from "./StatusMessage";
import { Icon } from "./Icon";

/** ARS policy form state. */
export type InsuranceDraft = {
  insurerId: string;
  insurerName: string;
  plan: string;
  policyNumber: string;
  expiresOn: string;
  notes: string;
};

/** Empty policy. */
export const blankInsuranceDraft = (): InsuranceDraft => ({ insurerId: "", insurerName: "", plan: "", policyNumber: "", expiresOn: "", notes: "" });

/** Form state from saved policies. */
export const draftsFromPolicies = (list: readonly InsurancePolicy[] | undefined): InsuranceDraft[] =>
  (list ?? []).map((p) => ({
    insurerId: p.insurerId,
    insurerName: p.insurerId === INSURER_OTHER ? p.insurerName : "",
    plan: p.plan ?? "",
    policyNumber: p.policyNumber,
    expiresOn: p.expiresOn ?? "",
    notes: p.notes ?? "",
  }));

/** Validates the drafts with the shared normalizer; `error` is already in Spanish. */
export function draftsToPolicies(drafts: readonly InsuranceDraft[]): { ok: true; value: InsurancePolicy[] } | { ok: false; error: string } {
  const r = normalizeInsurances(drafts);
  return r.ok ? { ok: true, value: r.value } : { ok: false, error: r.message };
}

/** ARS policy fields. */
export function InsuranceFields({ value, onChange, disabled }: { value: InsuranceDraft[]; onChange: (v: InsuranceDraft[]) => void; disabled?: boolean }) {
  const { t } = useI18n();
  const patch = (i: number, p: Partial<InsuranceDraft>) => onChange(value.map((d, j) => (j === i ? { ...d, ...p } : d)));
  return (
    <div className="insurance-fields" data-testid="insurance-fields">
      {value.map((d, i) => (
        <fieldset key={i} className="insurance-row" disabled={disabled} data-testid={`insurance-row-${i}`}>
          <legend>{t(i === 0 ? "insurancePrimary" : "insuranceSecondary")}</legend>
          <label>
            {t("insuranceInsurer")}
            <select value={d.insurerId} onChange={(e) => patch(i, { insurerId: e.target.value })} data-testid={`insurance-insurer-${i}`}>
              <option value="">{t("insuranceChoose")}</option>
              {INSURERS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
              <option value={INSURER_OTHER}>{t("insuranceOther")}</option>
            </select>
          </label>
          {d.insurerId === INSURER_OTHER && (
            <label>
              {t("insuranceOtherName")}
              <input maxLength={INSURANCE_LIMITS.insurerName} value={d.insurerName} onChange={(e) => patch(i, { insurerName: e.target.value })} data-testid={`insurance-other-${i}`} />
            </label>
          )}
          <label>
            {t("insurancePlan")}
            <input maxLength={INSURANCE_LIMITS.plan} value={d.plan} onChange={(e) => patch(i, { plan: e.target.value })} placeholder={t("insurancePlanHint")} />
          </label>
          <label>
            {t("insurancePolicy")}
            <input maxLength={INSURANCE_LIMITS.policyMax} autoComplete="off" value={d.policyNumber} onChange={(e) => patch(i, { policyNumber: e.target.value })} data-testid={`insurance-number-${i}`} />
          </label>
          <label>
            {t("insuranceExpires")}
            <input type="date" min="1990-01-01" max="2100-12-31" value={d.expiresOn} onChange={(e) => patch(i, { expiresOn: e.target.value })} />
          </label>
          <label>
            {t("insuranceNotes")}
            <input maxLength={INSURANCE_LIMITS.notes} value={d.notes} onChange={(e) => patch(i, { notes: e.target.value })} />
          </label>
          <button type="button" className="btn btn-secondary btn-small" onClick={() => onChange(value.filter((_, j) => j !== i))} data-testid={`insurance-remove-${i}`}>
            {t("insuranceRemove")}
          </button>
        </fieldset>
      ))}
      {value.length < INSURANCE_MAX_POLICIES && (
        <button type="button" className="btn btn-secondary btn-small" disabled={disabled} onClick={() => onChange([...value, blankInsuranceDraft()])} data-testid="insurance-add">
          + {t(value.length === 0 ? "insuranceAdd" : "insuranceAddSecondary")}
        </button>
      )}
    </div>
  );
}

/** Today in Dominican time (UTC-4). */
const todayKey = () => new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);

/**
 * Header block. Everyone who sees the patient (pharmacies and labs too) gets the read-only list;
 * with `save` (the patient themself, or a verified doctor) it also offers "Editar seguro".
 */
export function PatientInsurance({
  insurances,
  save,
}: {
  insurances: readonly InsurancePolicy[] | undefined;
  save?: (list: InsurancePolicy[]) => Promise<void>;
}) {
  const { t, lang } = useI18n();
  const list = insurances ?? [];
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<InsuranceDraft[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const today = todayKey();

  function open() {
    setDrafts(draftsFromPolicies(list));
    setError(null);
    setSaved(false);
    setEditing(true);
  }
  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!save) return;
    const r = draftsToPolicies(drafts);
    if (!r.ok) return setError(r.error);
    setBusy(true);
    setError(null);
    try {
      await save(r.value);
      setEditing(false);
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="patient-insurance" aria-label={t("insuranceTitle")} data-testid="patient-insurance">
      <h3 className="patient-insurance__title">{t("insuranceTitle")}</h3>
      {!editing && (
        <>
          {list.length === 0 ? (
            <p className="muted small" data-testid="insurance-none">
              {t("insuranceNone")}
            </p>
          ) : (
            <ul className="patient-insurance__list">
              {list.map((p, i) => (
                <li key={`${p.insurerId}-${i}`} data-testid={`insurance-item-${i}`}>
                  <strong>{p.insurerName}</strong>
                  {p.plan ? ` · ${p.plan}` : ""} — {t("insurancePolicyShort")} {p.policyNumber}
                  <span className="patient-insurance__badge">{insurancePriorityLabel(i)}</span>
                  {p.expiresOn &&
                    (insuranceExpired(p, today) ? (
                      <span className="patient-insurance__badge patient-insurance__badge--expired">{t("insuranceExpired")}</span>
                    ) : (
                      <span className="muted small"> · {t("insuranceUntil")} {p.expiresOn.split("-").reverse().join("/")}</span>
                    ))}
                  {p.notes && <span className="muted small"> — {p.notes}</span>}
                </li>
              ))}
            </ul>
          )}
          {saved && <StatusMessage kind="success">{t("insuranceSaved")}</StatusMessage>}
          {save && (
            <button type="button" className="btn btn-secondary btn-small" onClick={open} data-testid="insurance-edit">
              <Icon name="pencil" /> {t(list.length ? "insuranceEdit" : "insuranceAdd")}
            </button>
          )}
        </>
      )}
      {editing && (
        <form className="stack-form" onSubmit={onSubmit} noValidate data-testid="insurance-form" lang={lang}>
          <InsuranceFields value={drafts} onChange={setDrafts} disabled={busy} />
          {error && <StatusMessage kind="error">{error}</StatusMessage>}
          <div className="form-actions">
            <button type="submit" className="btn btn-primary btn-small" disabled={busy} data-testid="insurance-save">
              {busy ? t("loading") : t("insuranceSave")}
            </button>
            <button type="button" className="btn btn-secondary btn-small" disabled={busy} onClick={() => setEditing(false)}>
              {t("cancel")}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
