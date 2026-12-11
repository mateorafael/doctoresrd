/**
 * Medical bio card: blood type and who last updated the bio. Read-only for
 * patients, pharmacies and labs; doctors edit the blood type here
 * (PATCH /patients/:id/bio, logged). Allergies / medications / conditions are
 * header tags edited with "Editar etiquetas" (PatientTagEditor).
 */
import { useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { emrApi } from "../api/emr";
import { useI18n } from "../i18n/context";
import { formatDateTime } from "../utils/formatTime";
import { BLOOD_TYPES, type PatientLookupResult } from "../utils/emr";
import { StatusMessage } from "./StatusMessage";

type Bio = Pick<PatientLookupResult, "bloodType" | "medicalConditions" | "allergies"> &
  Partial<Pick<PatientLookupResult, "bioUpdatedAt" | "bioUpdatedByName" | "continuousMedications">>;

type Props = {
  bio: Bio;
  /** Doctor editing: token + patient id. */
  edit?: { token: string; patientId: string; onSaved: (p: PatientLookupResult) => void };
};

/** Doctor bio card. */
export function MedicalBioCard({ bio, edit }: Props) {
  const { t, lang } = useI18n();
  const [editing, setEditing] = useState(false);
  const [blood, setBlood] = useState(bio.bloodType ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!edit) return;
    setBusy(true);
    setError(null);
    try {
      const p = await emrApi.updateMedicalBio(edit.token, edit.patientId, { bloodType: blood || null });
      edit.onSaved(p);
      setEditing(false);
      setNotice(t("bioSaved"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-label={t("medicalBio")}>
      <div className="page-head">
        <h2 className="section-title">{t("medicalBio")}</h2>
        {edit && !editing && (
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={() => {
              setBlood(bio.bloodType ?? "");
              setNotice(null);
              setEditing(true);
            }}
          >
            {t("editBio")}
          </button>
        )}
      </div>
      {notice && <StatusMessage kind="success">{notice}</StatusMessage>}
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {!editing && (
        <>
          <div className="emr-chips">
            <span className="emr-chip emr-chip--blood">
              {t("bloodType")}: {bio.bloodType ?? t("notSpecified")}
            </span>
          </div>
          {bio.bioUpdatedAt && bio.bioUpdatedByName && (
            <p className="muted small">
              {t("bioUpdatedBy").replace("{who}", bio.bioUpdatedByName).replace("{date}", formatDateTime(bio.bioUpdatedAt, lang))}
            </p>
          )}
        </>
      )}
      {editing && (
        <form className="record-form" onSubmit={onSubmit} aria-label={t("editBio")}>
          <label>
            {t("bloodType")}
            <select value={blood} onChange={(e) => setBlood(e.target.value)}>
              <option value="">{t("notSpecified")}</option>
              {BLOOD_TYPES.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>
          <div className="record-actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? t("loading") : t("bioSave")}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setEditing(false)} disabled={busy}>
              {t("entryCancel")}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
