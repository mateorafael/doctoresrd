import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { ApiError, api } from "../api/client";
import { emrApi, tokenSubject } from "../api/emr";
import { RecordAccessLogSection } from "../components/AccessLog";
import { AddRecordEntryForm } from "../components/AddRecordEntryForm";
import { CreateDependentForm, DependentsPanel, MigrateDependentForm } from "../components/DependentsPanel";
import { CreatePatientForm } from "../components/CreatePatientForm";
import { RecoveryCodePanel } from "../components/RecoveryCodePanel";
import { MedicalBioCard } from "../components/MedicalBioCard";
import { PatientTags } from "../components/PatientTags";
import { PatientInsurance } from "../components/InsuranceEditor";
import { PatientTagEditor } from "../components/PatientTagEditor";
import { PatientTagHistory } from "../components/PatientTagHistory";
import { RecordEntryList } from "../components/MedicalRecord";
import { RecordTypeLegend } from "../components/RecordTypeLegend";
import { StatusMessage } from "../components/StatusMessage";
import { getAccountToken, getSessionRole } from "../auth/accountSession";
import { getDoctorToken } from "../auth/doctorSession";
import { useI18n } from "../i18n/context";
import { formatDateTime } from "../utils/formatTime";
import type { PracticeLocation } from "../types";
import {
  normalizeCedula,
  type PatientLookupHistoryItem,
  type PatientLookupResult,
  type PatientRecordView,
  type RecordEntry,
} from "../utils/emr";
import { Icon } from "../components/Icon";
import { ReferralsPanel, referralsApi, useReferralT } from "../components/Referrals";

/** Doctor view of a dependent: who the guardian is and, once 18+ (and only for the doctor who created it), the migrate button. */
export function DependentBanner({ token, patient, onMigrated }: { token: string; patient: PatientLookupResult; onMigrated: () => void }) {
  const { t } = useI18n();
  const [migrating, setMigrating] = useState(false);
  const dep = patient.dependent;
  if (!dep) return null;
  return (
    <section className="card dependents" data-testid="dependent-banner">
      <p>
        <span className="badge badge-warn">{t("dependentsBadge")}</span>{" "}
        {dep.guardianKind === "patient" && dep.guardianName ? t("dependentsOf").replace("{name}", dep.guardianName) : t("dependentsOfDoctor")}
      </p>
      {dep.canMigrate && !migrating && (
        <>
          <p className="muted small">{t("dependentsDoctorMigrateNote")}</p>
          <button type="button" className="btn btn-primary btn-small" data-testid="migrate-button" onClick={() => setMigrating(true)}>
            {t("dependentsMigrate")}
          </button>
        </>
      )}
      {dep.canMigrate && migrating && (
        <MigrateDependentForm
          name={patient.name}
          migrate={(input) => emrApi.doctorMigrateDependent(token, patient.id, input)}
          onCancel={() => setMigrating(false)}
          onDone={() => {
            setMigrating(false);
            onMigrated();
          }}
        />
      )}
    </section>
  );
}

/** Doctor, pharmacy or laboratory token (the only roles allowed to search patients). */
function lookupToken(): string | null {
  return getSessionRole() === "doctor" ? getDoctorToken() : getAccountToken(["pharmacy", "laboratory"]);
}

/** Doctor without an exequátur number on file (API answers 403 EXEQUATUR_REQUIRED). */
export function doctorNeedsExequatur(profile: { exequaturNumber?: string | null } | null | undefined): boolean {
  return !!profile && !(profile.exequaturNumber ?? "").trim();
}

/** Shown instead of the search form until the doctor adds the exequátur. */
export function ExequaturRequiredNotice() {
  const { t } = useI18n();
  return (
    <section className="card" data-testid="exequatur-required">
      <StatusMessage kind="error">{t("searchNeedsExequatur")}</StatusMessage>
      <Link className="btn btn-primary" to="/doctor#verification">
        {t("searchNeedsExequaturCta")}
      </Link>
    </section>
  );
}

/**
 * /buscar-paciente — cédula lookup (every lookup is written to the access log by
 * the API) and the "Historial" tab: patients this account looked up before.
 */
export function PatientSearchPage() {
  const { t, lang } = useI18n();
  const [params, setParams] = useSearchParams();
  const tabParam = params.get("tab");
  const tab: "search" | "history" | "referred" | "sent" =
    tabParam === "historial" ? "history" : tabParam === "referidos" ? "referred" : tabParam === "enviados" ? "sent" : "search";
  /** Deep link from a referral: `?paciente=<id>` opens that record (access was granted by the referral). */
  const deepPatientId = params.get("paciente");
  /** From the agenda booking panel: cédula in router state (never in the URL). */
  const stateCedula = (useLocation().state as { cedula?: string } | null)?.cedula ?? "";
  const [unreadReferrals, setUnreadReferrals] = useState(0);
  const { rt } = useReferralT();
  const token = lookupToken();
  const [cedula, setCedula] = useState("");
  const [result, setResult] = useState<PatientLookupResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<PatientLookupHistoryItem[] | null>(null);
  const role = getSessionRole();
  const [record, setRecord] = useState<PatientRecordView | null>(null);
  const [recordError, setRecordError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [amending, setAmending] = useState<RecordEntry | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [editingTags, setEditingTags] = useState(false);
  const [locations, setLocations] = useState<PracticeLocation[]>([]);
  /** Doctors: the cédula that wasn't found (offer "Crear perfil del paciente"). */
  const [notFoundCedula, setNotFoundCedula] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [creatingDependent, setCreatingDependent] = useState(false);
  const [created, setCreated] = useState(false);
  /** Doctors with no exequátur on file can't search, create or open patients. */
  const [needsExequatur, setNeedsExequatur] = useState(false);
  const me = tokenSubject(token);

  // Doctors: their consultorios for the receta header / "Firmado por … — Centro".
  useEffect(() => {
    if (role !== "doctor" || !token) return;
    api
      .getMyProfile(token)
      .then((d) => {
        setLocations(d.locations ?? []);
        setNeedsExequatur(doctorNeedsExequatur(d));
      })
      .catch(() => setLocations([]));
  }, [role, token]);

  // Open the expediente of the patient just found (each open is logged by the API).
  const loadRecord = useCallback(
    async (patientId: string) => {
      if (!token) return;
      setRecordError(null);
      try {
        setRecord(await emrApi.patientRecord(token, patientId));
      } catch (err) {
        setRecord(null);
        if (err instanceof ApiError && err.code === "EXEQUATUR_REQUIRED") setNeedsExequatur(true);
        setRecordError(err instanceof ApiError ? err.message : t("errorGeneric"));
      }
    },
    [token, t]
  );

  useEffect(() => {
    if (role !== "doctor" || !token) return;
    referralsApi.unread(token).then((r) => setUnreadReferrals(r.unread), () => undefined);
  }, [role, token]);

  useEffect(() => {
    if (!token || !deepPatientId) return;
    emrApi.lookupPatient(token, { patientId: deepPatientId }).then(setResult, (err) =>
      setError(err instanceof ApiError ? err.message : t("errorGeneric"))
    );
  }, [token, deepPatientId, t]);

  useEffect(() => {
    if (!token || !stateCedula || deepPatientId) return;
    setCedula(stateCedula);
    emrApi.lookupPatient(token, { cedula: stateCedula }).then(setResult, (err) =>
      setError(err instanceof ApiError ? err.message : t("errorGeneric"))
    );
  }, [token, stateCedula, deepPatientId, t]);

  useEffect(() => {
    setRecord(null);
    setAdding(false);
    setAmending(null);
    setSaved(null);
    setEditingTags(false);
    if (result) void loadRecord(result.id);
  }, [result, loadRecord]);

  const loadHistory = useCallback(async () => {
    if (!token) return;
    try {
      setHistory(await emrApi.lookupHistory(token));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    }
  }, [token, t]);

  useEffect(() => {
    if (tab === "history") void loadHistory();
  }, [tab, loadHistory]);

  if (!token) {
    return (
      <div className="page">
        <h1>{t("searchPatientTitle")}</h1>
        <StatusMessage kind="empty">{t("searchNeedsLogin")}</StatusMessage>
        <Link className="btn btn-primary" to="/login">
          {t("login")}
        </Link>
      </div>
    );
  }

  async function run(query: { cedula: string } | { patientId: string } | { dependentId: string }) {
    if (!token) return;
    setBusy(true);
    setError(null);
    setResult(null);
    setNotFoundCedula(null);
    setCreating(false);
    setCreated(false);
    try {
      setResult(await emrApi.lookupPatient(token, query));
    } catch (err) {
      if (err instanceof ApiError && err.code === "EXEQUATUR_REQUIRED") {
        setNeedsExequatur(true);
      } else if (role === "doctor" && "cedula" in query && err instanceof ApiError && err.code === "PATIENT_NOT_FOUND") {
        setNotFoundCedula(query.cedula);
      } else {
        setError(err instanceof ApiError ? err.message : t("errorGeneric"));
      }
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!normalizeCedula(cedula)) {
      setError(t("cedulaInvalid"));
      setResult(null);
      return;
    }
    void run({ cedula });
  }

  const setTab = (next: typeof tab) => {
    const p = new URLSearchParams();
    if (next === "history") p.set("tab", "historial");
    if (next === "referred") p.set("tab", "referidos");
    if (next === "sent") p.set("tab", "enviados");
    if (next !== "search") setResult(null);
    setParams(p);
    setError(null);
  };

  return (
    <div className="page emr-page">
      <h1>{t("searchPatientTitle")}</h1>
      <p className="muted">{t("searchPatientSub")}</p>
      <div className="emr-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "search"} className={tab === "search" ? "is-active" : ""} onClick={() => setTab("search")}>
          {t("searchTab")}
        </button>
        <button type="button" role="tab" aria-selected={tab === "history"} className={tab === "history" ? "is-active" : ""} onClick={() => setTab("history")}>
          {t("historyTab")}
        </button>
        {role === "doctor" && (
          <>
            <button type="button" role="tab" data-testid="tab-referred" aria-selected={tab === "referred"} className={tab === "referred" ? "is-active" : ""} onClick={() => setTab("referred")}>
              {rt("tabReceived")}
              {unreadReferrals > 0 && <span className="tab-badge" aria-label={`${unreadReferrals} ${rt("unread")}`}>{unreadReferrals}</span>}
            </button>
            <button type="button" role="tab" data-testid="tab-sent" aria-selected={tab === "sent"} className={tab === "sent" ? "is-active" : ""} onClick={() => setTab("sent")}>
              {rt("tabSent")}
            </button>
          </>
        )}
      </div>

      {role === "doctor" && tab === "referred" && <ReferralsPanel token={token} mode="received" onUnread={setUnreadReferrals} />}
      {role === "doctor" && tab === "sent" && <ReferralsPanel token={token} mode="sent" />}

      {tab === "search" && role === "doctor" && needsExequatur && <ExequaturRequiredNotice />}

      {tab === "search" && !(role === "doctor" && needsExequatur) && (
        <form className="card emr-inline-form" onSubmit={onSubmit} role="search">
          <label>
            {t("cedula")}
            <input
              required
              inputMode="numeric"
              placeholder="001-1234567-8"
              maxLength={13}
              autoComplete="off"
              value={cedula}
              onChange={(e) => setCedula(e.target.value)}
            />
          </label>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? t("loading") : t("searchSubmit")}
          </button>
        </form>
      )}

      {tab === "history" && (
        <section className="card" aria-label={t("historyTab")}>
          {!history && !error && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
          {history && history.length === 0 && <StatusMessage kind="empty">{t("historyEmpty")}</StatusMessage>}
          {history && history.length > 0 && (
            <ul className="emr-history">
              {history.map((h) => (
                <li key={h.patientId}>
                  <span className="emr-avatar" aria-hidden>
                    {h.photoUrl ? <img src={h.photoUrl} alt="" /> : h.name.slice(0, 1)}
                  </span>
                  <span className="emr-history__main">
                    <strong>{h.name}</strong>
                    <span className="muted small">
                      {h.cedulaMasked} · {t("historyLastViewed").replace("{date}", formatDateTime(h.lastViewedAt, lang))} ·{" "}
                      {t("historyViews").replace("{n}", String(h.views))}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-small"
                    onClick={() => {
                      setTab("search");
                      void run({ patientId: h.patientId });
                    }}
                  >
                    {t("open")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {error && <StatusMessage kind="error">{error}</StatusMessage>}

      {tab === "search" && role === "doctor" && token && !needsExequatur && !result && (
        <section className="card" data-testid="doctor-dependent-standalone">
          {creatingDependent ? (
            <CreateDependentForm
              create={(input) => emrApi.createDependentFor(token, null, input)}
              onCancel={() => setCreatingDependent(false)}
              onCreated={(d) => {
                setCreatingDependent(false);
                void run({ patientId: d.id });
              }}
            />
          ) : (
            <button type="button" className="btn btn-secondary" onClick={() => setCreatingDependent(true)}>
              + {t("dependentsAddNoGuardian")}
            </button>
          )}
        </section>
      )}

      {notFoundCedula && tab === "search" && !creating && (
        <section className="card" data-testid="patient-not-found">
          <StatusMessage kind="empty">{t("createPatientNotFound")}</StatusMessage>
          <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
            + {t("createPatientCta")}
          </button>
        </section>
      )}
      {notFoundCedula && tab === "search" && creating && token && (
        <CreatePatientForm
          token={token}
          initialCedula={notFoundCedula}
          onCancel={() => setCreating(false)}
          onCreated={(p) => {
            setNotFoundCedula(null);
            setCreating(false);
            setCreated(true);
            setResult(p);
          }}
        />
      )}
      {created && result && tab === "search" && <StatusMessage kind="success">{t("createPatientSaved")}</StatusMessage>}

      {result && tab === "search" && (
        <>
          <section className="card emr-profile" aria-label={result.name}>
            <div className="emr-profile__photo">
              {result.photoUrl ? <img src={result.photoUrl} alt="" /> : <span aria-hidden>{result.name.slice(0, 1)}</span>}
            </div>
            <div>
              <h2 className="section-title">{result.name}</h2>
              <dl className="emr-facts">
                <dt>{t("cedula")}</dt>
                <dd>{result.cedula || t("dependentsNoCedula")}</dd>
                <dt>{t("birthDate")}</dt>
                <dd>
                  {result.birthDate ?? t("notSpecified")}
                  {result.age !== null ? ` (${t("ageYears").replace("{n}", String(result.age))})` : ""}
                </dd>
              </dl>
              <PatientTags patient={record?.patient ?? result} />
              <PatientInsurance
                key={`ins-${result.id}`}
                insurances={result.insurances}
                save={
                  role === "doctor" && token
                    ? async (list) => {
                        setResult(await emrApi.updatePatientInsurance(token, result.id, list));
                      }
                    : undefined
                }
              />
              {record?.canEditTags && token && !editingTags && (
                <button type="button" className="btn btn-secondary btn-small tag-edit-button" onClick={() => setEditingTags(true)}>
                  <Icon name="pencil" /> {t("tagsEdit")}
                </button>
              )}
            </div>
          </section>

          {record?.canEditTags && token && editingTags && (
            <PatientTagEditor
              key={`tags-${result.id}`}
              token={token}
              patientId={result.id}
              patient={record.patient}
              onSaved={(p) => {
                setRecord((prev) => (prev ? { ...prev, patient: p } : prev));
                // Refresh the tag history (each change is logged as a record view too).
                void loadRecord(result.id);
              }}
              onClose={() => setEditingTags(false)}
            />
          )}

          <MedicalBioCard
            key={result.id}
            bio={record?.patient ?? result}
            edit={
              record?.canEditBio && token
                ? {
                    token,
                    patientId: result.id,
                    onSaved: (p) => setRecord((prev) => (prev ? { ...prev, patient: p } : prev)),
                  }
                : undefined
            }
          />

          {record && <PatientTagHistory changes={record.tagHistory ?? []} />}

          {role === "doctor" && token && record && (
            <RecordAccessLogSection
              load={(pg) => emrApi.patientAccessLog(token, record.patient.id, pg)}
              refreshKey={`${record.patient.id}:${record.entries.length}`}
            />
          )}

          {role === "doctor" && token && (record?.patient ?? result).dependent && (
            <DependentBanner
              token={token}
              patient={record?.patient ?? result}
              onMigrated={() => void run({ patientId: result.id })}
            />
          )}
          {role === "doctor" && token && !(record?.patient ?? result).dependent && (
            <DependentsPanel
              key={`deps-${result.id}`}
              load={async () => (await emrApi.patientRecord(token, result.id)).patient.dependents ?? []}
              create={(input) => emrApi.createDependentFor(token, result.id, input)}
              onOpen={(d) => void run({ dependentId: d.id })}
              addLabel={t("dependentsAddForGuardian")}
            />
          )}
          {role === "doctor" && record && token && !(record.patient.dependent) && (
            <RecoveryCodePanel token={token} patientId={result.id} claimed={record.patient.claimed !== false} />
          )}

          <section className="card" aria-labelledby="expediente">
            <div className="page-head">
              <h2 id="expediente" className="section-title">
                {t("recordTitle")}
              </h2>
              {record && record.canAddTypes.length > 0 && !adding && !amending && (
                <button
                  type="button"
                  className="btn btn-primary btn-small"
                  onClick={() => {
                    setSaved(null);
                    setAdding(true);
                  }}
                >
                  + {role === "laboratory" ? t("recordAddLabResult") : t("recordAddEntry")}
                </button>
              )}
            </div>
            <p className="muted small">
              {record?.visibleTypes !== "all" && record ? `${t(role === "laboratory" ? "recordLabOnly" : "recordPharmacyOnly")} ` : ""}
              {t("recordLoggedNote")}
            </p>
            {saved && <StatusMessage kind="success">{saved}</StatusMessage>}
            {recordError && <StatusMessage kind="error">{recordError}</StatusMessage>}
            {!record && !recordError && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
            {record && token && (adding || amending) && (
              <AddRecordEntryForm
                key={amending?.id ?? "new"}
                token={token}
                patientId={result.id}
                allowedTypes={record.canAddTypes}
                isLab={role === "laboratory"}
                locations={locations}
                amending={amending}
                onCancel={() => {
                  setAdding(false);
                  setAmending(null);
                }}
                onSaved={() => {
                  setAdding(false);
                  setAmending(null);
                  setSaved(t("entrySaved"));
                  void loadRecord(result.id);
                }}
              />
            )}
            {record && token && (
              <RecordEntryList
                entries={record.entries}
                token={token}
                canAmend={(e) =>
                  record.canAddTypes.includes(e.type) && !(e.type === "lab_order" && e.fulfilledAt) && e.authorType === role && e.authorId === me && !adding && !amending
                }
                onAmend={(e) => {
                  setSaved(null);
                  setAmending(e);
                }}
                canFulfill={record.canFulfill}
                onFulfilled={(updated) => {
                  if (updated.fulfilledAt) {
                    setRecord((prev) =>
                      prev ? { ...prev, entries: prev.entries.map((x) => (x.id === updated.id ? { ...x, ...updated } : x)) } : prev
                    );
                  } else {
                    void loadRecord(result.id);
                  }
                }}
              />
            )}
            {record && <RecordTypeLegend />}
          </section>
        </>
      )}
    </div>
  );
}
