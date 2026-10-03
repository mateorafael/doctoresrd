import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { emrApi } from "../api/emr";
import { RecordTypeLegend } from "../components/RecordTypeLegend";
import { StatusMessage } from "../components/StatusMessage";
import { getAccountToken, getSessionRole } from "../auth/accountSession";
import { getDoctorToken } from "../auth/doctorSession";
import { useI18n } from "../i18n/context";
import { formatDateTime } from "../utils/formatTime";
import { normalizeCedula, type PatientLookupHistoryItem, type PatientLookupResult } from "../utils/emr";

/** Doctor, pharmacy or laboratory token (the only roles allowed to search patients). */
function lookupToken(): string | null {
  return getSessionRole() === "doctor" ? getDoctorToken() : getAccountToken(["pharmacy", "laboratory"]);
}

/**
 * /buscar-paciente — cédula lookup (every lookup is written to the access log by
 * the API) and the "Historial" tab: patients this account looked up before.
 */
export function PatientSearchPage() {
  const { t, lang } = useI18n();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "historial" ? "history" : "search";
  const token = lookupToken();
  const [cedula, setCedula] = useState("");
  const [result, setResult] = useState<PatientLookupResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<PatientLookupHistoryItem[] | null>(null);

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

  async function run(query: { cedula: string } | { patientId: string }) {
    if (!token) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await emrApi.lookupPatient(token, query));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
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

  const setTab = (next: "search" | "history") => {
    const p = new URLSearchParams();
    if (next === "history") p.set("tab", "historial");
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
      </div>

      {tab === "search" && (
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

      {result && tab === "search" && (
        <section className="card emr-profile" aria-label={result.name}>
          <div className="emr-profile__photo">
            {result.photoUrl ? <img src={result.photoUrl} alt="" /> : <span aria-hidden>{result.name.slice(0, 1)}</span>}
          </div>
          <div>
            <h2 className="section-title">{result.name}</h2>
            <dl className="emr-facts">
              <dt>{t("cedula")}</dt>
              <dd>{result.cedula}</dd>
              <dt>{t("birthDate")}</dt>
              <dd>
                {result.birthDate ?? t("notSpecified")}
                {result.age !== null ? ` (${t("ageYears").replace("{n}", String(result.age))})` : ""}
              </dd>
              <dt>{t("bloodType")}</dt>
              <dd>{result.bloodType ?? t("notSpecified")}</dd>
              <dt>{t("conditions")}</dt>
              <dd>{result.medicalConditions.length ? result.medicalConditions.join(", ") : t("notSpecified")}</dd>
            </dl>
          </div>
          <div className="emr-records-placeholder">
            <h3>{t("myMedicalHistory").replace(/^Mi /, "").replace(/^My /, "")}</h3>
            <StatusMessage kind="empty">{t("recordsPlaceholder")}</StatusMessage>
            <RecordTypeLegend />
          </div>
        </section>
      )}
    </div>
  );
}
