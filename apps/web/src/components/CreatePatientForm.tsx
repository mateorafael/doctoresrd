/**
 * Doctor creates a patient profile (name, cédula, birth date, phone, optional photo).
 */
import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { emrApi, fileToBase64 } from "../api/emr";
import { useI18n } from "../i18n/context";
import { formatDate } from "../utils/formatTime";
import { cedulaCheckDigitOk, formatCedula, normalizeCedula, type PatientLookupResult } from "../utils/emr";
import { StatusMessage } from "./StatusMessage";
import { InsuranceFields, draftsToPolicies, type InsuranceDraft } from "./InsuranceEditor";

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
/** Same shape the API accepts (it re-validates). */
const PHONE_RE = /^[+\d][\d\s().-]{6,24}$/;

/**
 * Buscar Paciente, cédula not found (doctors): create a "no reclamado" profile.
 * Two steps: fill in → review + explicit confirmation of name and date of birth
 * with the patient → save (the API logs who created it).
 */
export function CreatePatientForm({
  token,
  initialCedula,
  onCreated,
  onCancel,
}: {
  token: string;
  initialCedula: string;
  onCreated: (p: PatientLookupResult) => void;
  onCancel: () => void;
}) {
  const { t, lang } = useI18n();
  const [f, setF] = useState({ cedula: initialCedula, name: "", birthDate: "", phone: "" });
  const [ins, setIns] = useState<InsuranceDraft[]>([]);
  const [step, setStep] = useState<"edit" | "confirm">("edit");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Optional photo, checked again by the API (magic bytes, ≤ 5 MB). */
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!photo || typeof URL === "undefined" || !URL.createObjectURL) return setPhotoPreview(null);
    const url = URL.createObjectURL(photo);
    setPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);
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
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((prev) => ({ ...prev, [k]: e.target.value }));
  const today = new Date().toISOString().slice(0, 10);

  function onReview(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const digits = normalizeCedula(f.cedula);
    if (!digits) return setError(t("cedulaInvalid"));
    if (!cedulaCheckDigitOk(digits)) return setError(t("createPatientCheckDigit"));
    if (f.name.trim().replace(/\s+/g, " ").length < 3) return setError(t("createPatientNameInvalid"));
    if (!f.birthDate) return setError(t("createPatientBirthRequired"));
    const phone = f.phone.trim();
    if (!phone) return setError(t("createPatientPhoneRequired"));
    if (!PHONE_RE.test(phone)) return setError(t("createPatientPhoneInvalid"));
    const insR = draftsToPolicies(ins);
    if (!insR.ok) return setError(insR.error);
    setConfirmed(false);
    setStep("confirm");
  }

  async function onSave() {
    if (!confirmed) return;
    setBusy(true);
    setError(null);
    try {
      const p = await emrApi.createUnclaimedPatient(token, {
        cedula: f.cedula,
        name: f.name.trim(),
        birthDate: f.birthDate,
        phone: f.phone.trim(),
        photoBase64: photo ? await fileToBase64(photo) : null,
        insurances: (() => { const r = draftsToPolicies(ins); return r.ok ? r.value : []; })(),
        confirmed: true,
      });
      onCreated(p);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
      setStep("edit");
    } finally {
      setBusy(false);
    }
  }

  const digits = normalizeCedula(f.cedula);
  return (
    <section className="card create-patient" aria-label={t("createPatientTitle")} data-testid="create-patient">
      <h2 className="section-title">{t("createPatientTitle")}</h2>
      <p className="muted small">{t("createPatientHelp")}</p>
      {step === "edit" ? (
        <form className="stack-form" onSubmit={onReview} noValidate>
          <label>
            {t("cedula")}
            <input inputMode="numeric" maxLength={13} autoComplete="off" value={f.cedula} onChange={set("cedula")} required />
          </label>
          <label>
            {t("createPatientName")}
            <input maxLength={120} autoComplete="off" value={f.name} onChange={set("name")} required />
          </label>
          <label>
            {t("createPatientBirthDate")}
            <input type="date" max={today} min="1900-01-01" value={f.birthDate} onChange={set("birthDate")} required />
          </label>
          <label>
            {t("createPatientPhone")}
            <input type="tel" maxLength={25} autoComplete="off" value={f.phone} onChange={set("phone")} required />
          </label>
          <label>
            {t("createPatientPhoto")}
            <input type="file" accept={PHOTO_TYPES.join(",")} onChange={onPhoto} data-testid="create-patient-photo" />
          </label>
          <h3 className="section-title">{t("insuranceFormHelp")}</h3>
          <InsuranceFields value={ins} onChange={setIns} />
          {error && <StatusMessage kind="error">{error}</StatusMessage>}
          <div className="form-actions">
            <button type="submit" className="btn btn-primary">
              {t("createPatientReview")}
            </button>
            <button type="button" className="btn btn-secondary" onClick={onCancel}>
              {t("cancel")}
            </button>
          </div>
        </form>
      ) : (
        <div className="stack-form" data-testid="create-patient-confirm">
          <h3 className="section-title">{t("createPatientConfirmTitle")}</h3>
          <dl className="emr-facts">
            <dt>{t("cedula")}</dt>
            <dd>{digits ? formatCedula(digits) : f.cedula}</dd>
            <dt>{t("createPatientName")}</dt>
            <dd>
              <strong>{f.name.trim().replace(/\s+/g, " ")}</strong>
            </dd>
            <dt>{t("createPatientBirthDate")}</dt>
            <dd>
              <strong>{formatDate(f.birthDate, lang)}</strong>
            </dd>
            <dt>{t("phone")}</dt>
            <dd>{f.phone.trim()}</dd>
            {photo && (
              <>
                <dt>{t("createPatientPhotoShort")}</dt>
                <dd>
                  {photoPreview ? (
                    <img className="create-patient__photo" src={photoPreview} alt={t("createPatientPhotoAlt")} width={96} height={96} />
                  ) : (
                    photo.name
                  )}
                </dd>
              </>
            )}
          </dl>
          <label className="checkbox-row">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            <span>{t("createPatientConfirmCheck")}</span>
          </label>
          {error && <StatusMessage kind="error">{error}</StatusMessage>}
          <div className="form-actions">
            <button type="button" className="btn btn-primary" disabled={!confirmed || busy} onClick={() => void onSave()}>
              {busy ? t("loading") : t("createPatientSave")}
            </button>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setStep("edit")}>
              {t("createPatientEdit")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
