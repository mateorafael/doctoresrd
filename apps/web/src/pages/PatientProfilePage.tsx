/**
 * Patient profile: data, ARS, dependents, medical record.
 */
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import { emrApi, fileToBase64 } from "../api/emr";
import { MedicalBioCard } from "../components/MedicalBioCard";
import { PatientTags } from "../components/PatientTags";
import { PatientInsurance } from "../components/InsuranceEditor";
import { PatientTagHistory } from "../components/PatientTagHistory";
import { DependentsPanel } from "../components/DependentsPanel";
import { DependentRecordView } from "../components/DependentRecordView";
import { RecordEntryList } from "../components/MedicalRecord";
import { RecordTypeLegend } from "../components/RecordTypeLegend";
import { StatusMessage } from "../components/StatusMessage";
import { clearAccountSession, logoutAccount, getAccountToken } from "../auth/accountSession";
import { useI18n } from "../i18n/context";
import { formatDate } from "../utils/formatTime";
import type { DependentSummary, PatientRecordView, PatientSelf } from "../utils/emr";

/** /paciente — the patient's private profile (photo + phone editable) and "Mi historial médico". */
export function PatientProfilePage() {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const token = getAccountToken("patient");
  const [me, setMe] = useState<PatientSelf | null>(null);
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [record, setRecord] = useState<PatientRecordView | null>(null);
  const [recordError, setRecordError] = useState<string | null>(null);
  const [openDependent, setOpenDependent] = useState<DependentSummary | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const p = await emrApi.patientMe(token);
      setMe(p);
      setPhone(p.phone ?? "");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearAccountSession();
        navigate("/login?tipo=paciente", { replace: true });
        return;
      }
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    }
  }, [token, navigate, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // Own expediente, read-only (the API logs this view too).
  useEffect(() => {
    if (!token) return;
    emrApi
      .myRecord(token)
      .then(setRecord)
      .catch((err) => setRecordError(err instanceof ApiError ? err.message : t("errorGeneric")));
  }, [token, t]);

  if (!token) return <Navigate to="/login?tipo=paciente" replace />;

  async function onPhoto(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !token) return;
    setBusy(true);
    setError(null);
    try {
      const { photoUrl } = await emrApi.patientPhoto(token, await fileToBase64(file));
      setMe((prev) => (prev ? { ...prev, photoUrl } : prev));
      setNotice(t("photoUpdated"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  }

  async function onSavePhone(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      setMe(await emrApi.patientUpdate(token, { phone: phone.trim() || null }));
      setNotice(t("phoneSaved"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  function logout() {
    logoutAccount();
    navigate("/", { replace: true });
  }

  return (
    <div className="page emr-page">
      <div className="page-head">
        <h1>{t("myProfile")}</h1>
        <div className="page-head__actions">
          <Link className="btn btn-secondary" to="/paciente/citas" data-testid="my-bookings-link">
            {t("myBookingsLink")}
          </Link>{" "}
          <Link className="btn btn-secondary" to="/paciente/accesos" data-testid="my-access-log-link">
            {t("myAccessLogLink")}
          </Link>{" "}
          <button type="button" className="btn btn-secondary" onClick={logout}>
            {t("logout")}
          </button>
        </div>
      </div>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {notice && <StatusMessage kind="success">{notice}</StatusMessage>}
      {!me && !error && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
      {me && (
        <>
          <section className="card emr-profile" aria-label={t("myProfile")}>
            <div className="emr-profile__photo">
              {me.photoUrl ? <img src={me.photoUrl} alt="" /> : <span aria-hidden>{me.name.slice(0, 1)}</span>}
              <label className="btn btn-secondary btn-small">
                {t("changePhoto")}
                <input type="file" accept="image/jpeg,image/png,image/webp" onChange={onPhoto} disabled={busy} hidden />
              </label>
            </div>
            <dl className="emr-facts">
              <dt>{t("fullName")}</dt>
              <dd>{me.name}</dd>
              <dt>{t("cedula")}</dt>
              <dd>{me.cedula}</dd>
              <dt>{t("email")}</dt>
              <dd>{me.email}</dd>
              <dt>{t("birthDate")}</dt>
              <dd>{me.birthDate ? formatDate(me.birthDate, lang) : t("notSpecified")}</dd>
            </dl>
            <PatientTags patient={record?.patient ?? me} />
            <PatientInsurance
              insurances={me.insurances}
              save={async (list) => {
                if (!token) return;
                setMe(await emrApi.updateMyInsurance(token, list));
              }}
            />
            <form className="emr-inline-form" onSubmit={onSavePhone}>
              <label>
                {t("phone")}
                <input type="tel" maxLength={25} value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" />
              </label>
              <button type="submit" className="btn btn-primary btn-small" disabled={busy}>
                {t("savePhone")}
              </button>
            </form>
            <p className="muted small">{t("profilePrivateNote")}</p>
            <p className="muted small">{t("identityLockedNote")}</p>
          </section>

          <MedicalBioCard bio={record?.patient ?? { ...me, bioUpdatedAt: null, bioUpdatedByName: null }} />
          {record && <PatientTagHistory changes={record.tagHistory ?? []} />}

          <section className="card" aria-labelledby="mi-historial">
            <h2 id="mi-historial" className="section-title">
              {t("myMedicalHistory")}
            </h2>
            {recordError && <StatusMessage kind="error">{recordError}</StatusMessage>}
            {!record && !recordError && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
            {record && token && <RecordEntryList entries={record.entries} token={token} />}
            <RecordTypeLegend />
          </section>

          {token && openDependent ? (
            <DependentRecordView token={token} dep={openDependent} onBack={() => setOpenDependent(null)} />
          ) : (
            token && (
              <DependentsPanel
                load={() => emrApi.myDependents(token)}
                create={(input) => emrApi.createMyDependent(token, input)}
                migrate={(id, input) => emrApi.migrateMyDependent(token, id, input)}
                onOpen={setOpenDependent}
              />
            )
          )}
        </>
      )}
    </div>
  );
}
