/**
 * Admin area: doctors, verifications, users, reports, events.
 */
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { FREE_MODE, adminQueueTitleKey, adminVerificationQueue, canAdminApprove, isMissingExequatur } from "../utils/freeMode";
import { Link, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../api/client";
import { adminLoginErrorMessage } from "../utils/adminLoginError";
import {
  clearAdminSession, logoutAdmin,
  getAdminToken,
  setAdminToken,
} from "../auth/adminSession";
import { AdminReportsPanel } from "../components/AdminReportsPanel";
import { AdminFacilitiesPanel } from "../components/AdminFacilitiesPanel";
import { AdminUsersPanel } from "../components/AdminUsersPanel";
import { AdminDependents18Panel } from "../components/AdminDependents18Panel";
import { AdminAccountResetPanel } from "../components/AdminAccountResetPanel";
import { AdminAuditPanel } from "../components/AccessLog";
import { AdminEventsPanel, type LogFilters } from "../components/AdminEventsPanel";
import { SystemHealthCard } from "../components/SystemHealthCard";
import type { SystemHealth } from "../api/client";
import type { AdminEventsSummary } from "../utils/events";
import { fillTemplate } from "../utils/bookingCancel";
import { StatusMessage } from "../components/StatusMessage";
import type { DictKey } from "../i18n/dict";
import { useI18n } from "../i18n/context";
import type { AdminDoctorRow, DoctorSummary } from "../types";
import { formatRdDate } from "../utils/billingState";
import { PLAN_AMOUNT_DOP, formatDop } from "../utils/planPricing";

/** Item 20: plan (mensual/anual) label for admin views. */
function planLabel(d: AdminDoctorRow, t: (k: DictKey) => string): string {
  if (FREE_MODE) return t("freePlanShort");
  if (!d.plan) return "—";
  const name = d.plan === "yearly" ? t("planYearlyLabel") : t("planMonthlyLabel");
  return `${name} · ${formatDop(d.planAmountDop ?? PLAN_AMOUNT_DOP[d.plan])}`;
}

/** Plan status: active / canceled (active until …) / past due / canceled / no plan. */
function planStatusLabel(
  d: AdminDoctorRow,
  t: (k: DictKey) => string,
  lang: "es" | "en"
): string {
  switch (d.subscriptionStatus) {
    case "active":
      return d.subscriptionCancelAtPeriodEnd && d.subscriptionEndsAt
        ? t("adminPlanCanceling").replace("{date}", formatRdDate(d.subscriptionEndsAt, lang))
        : t("adminPlanActive");
    case "past_due":
      return d.paymentGraceUntil && d.publiclyVisible
        ? t("adminPlanPastDueGrace").replace("{date}", formatRdDate(d.paymentGraceUntil, lang))
        : t("adminPlanPastDue");
    case "canceled":
      return t("adminPlanCanceled");
    default:
      return t("adminPlanNone");
  }
}

/** Plan renewal text. */
function renewalLabel(d: AdminDoctorRow, lang: "es" | "en"): string {
  const iso = d.subscriptionRenewsAt ?? d.subscriptionEndsAt ?? null;
  return iso ? formatRdDate(iso, lang) : "—";
}

/** Verification status text. */
function verificationLabel(
  status: DoctorSummary["verificationStatus"],
  t: (k: DictKey) => string
): string {
  switch (status) {
    case "pending":
      return t("verificationPending");
    case "verified":
      return t("verificationVerified");
    case "rejected":
      return t("verificationRejected");
    default:
      return t("verificationNone");
  }
}

/** Admin page. */
export function AdminPage() {
  const { t, lang } = useI18n();
  const [token, setToken] = useState<string | null>(() => getAdminToken());
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginErr, setLoginErr] = useState<string | null>(null);
  const [rows, setRows] = useState<AdminDoctorRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [emailDraft, setEmailDraft] = useState("");
  /** Doctor rejection: null = closed, string = reason being typed. */
  const [rejectNote, setRejectNote] = useState<string | null>(null);
  useEffect(() => setRejectNote(null), [selectedId]);
  const [detailBusy, setDetailBusy] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const tab: "doctors" | "facilities" | "reports" | "log" | "accounts" | "audit" | "users" | "dependents18" =
    tabParam === "reportes"
      ? "reports"
      : tabParam === "registro"
        ? "log"
        : tabParam === "establecimientos"
          ? "facilities"
          : tabParam === "cuentas"
            ? "accounts"
            : tabParam === "auditoria"
              ? "audit"
              : tabParam === "usuarios"
                ? "users"
                : tabParam === "dependientes18"
                  ? "dependents18"
                  : "doctors";
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [healthErr, setHealthErr] = useState<string | null>(null);
  const [eventsSummary, setEventsSummary] = useState<AdminEventsSummary | null>(null);
  const [logPreset, setLogPreset] = useState<{ key: number; filters: Partial<LogFilters> }>(() => ({
    key: 0,
    filters: searchParams.get("q") ? { q: searchParams.get("q") ?? "" } : {},
  }));

  function selectTab(next: "doctors" | "facilities" | "reports" | "log" | "accounts" | "audit" | "users" | "dependents18") {
    setSearchParams(
      next === "reports"
        ? { tab: "reportes" }
        : next === "log"
          ? { tab: "registro" }
          : next === "facilities"
            ? { tab: "establecimientos" }
            : next === "accounts"
              ? { tab: "cuentas" }
              : next === "audit"
                ? { tab: "auditoria" }
                : next === "users"
                  ? { tab: "usuarios" }
                  : next === "dependents18"
                    ? { tab: "dependientes18" }
                    : {},
      { replace: true }
    );
  }

  const loadSummary = useCallback(async (tok: string) => {
    try {
      setEventsSummary(await api.getAdminEventsSummary(tok));
    } catch {
      /* badge is optional */
    }
  }, []);

  const loadHealth = useCallback(async () => {
    setHealthErr(null);
    try {
      setHealth(await api.getHealth());
    } catch (e) {
      setHealthErr(e instanceof ApiError ? e.message : t("errorGeneric"));
    }
  }, [t]);

  useEffect(() => {
    if (!token) return;
    void loadSummary(token);
    void loadHealth();
  }, [token, loadSummary, loadHealth]);

  /** Red Registro badge: errors of the last 24 h this admin has not opened yet. */
  const logBadge = eventsSummary ? eventsSummary.unreadErrorsLast24h ?? eventsSummary.errorsLast24h : 0;

  function seeErrors() {
    setLogPreset((p) => ({ key: p.key + 1, filters: { level: "error" } }));
    selectTab("log");
  }

  const load = useCallback(
    async (tok: string) => {
      setLoading(true);
      setActionErr(null);
      try {
        const list = await api.listAdminDoctors(tok);
        setRows(list);
      } catch (e) {
        setRows(null);
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
          setToken(null);
          clearAdminSession();
        }
        setActionErr(e instanceof ApiError ? e.message : t("errorGeneric"));
      } finally {
        setLoading(false);
      }
    },
    [t]
  );

  useEffect(() => {
    if (token) void load(token);
  }, [token, load]);

  const pending = useMemo(() => adminVerificationQueue(rows ?? []), [rows]);

  const selected = useMemo(
    () => (rows ?? []).find((d) => d.id === selectedId) ?? null,
    [rows, selectedId]
  );

  useEffect(() => {
    if (selected) {
      setEmailDraft(selected.email ?? "");
      setMsg(null);
      setActionErr(null);
    }
  }, [selected]);

  async function onLogin(e: FormEvent) {
    e.preventDefault();
    setLoginBusy(true);
    setLoginErr(null);
    try {
      const res = await api.adminLogin(username.trim(), password);
      setAdminToken(res.token);
      setPassword("");
      setToken(res.token);
    } catch (err) {
      setLoginErr(err instanceof ApiError ? adminLoginErrorMessage(err, t) : t("errorGeneric"));
    } finally {
      setLoginBusy(false);
    }
  }

  const logout = useCallback(() => {
    setToken(null);
    setRows(null);
    setSelectedId(null);
    logoutAdmin();
  }, []);

  async function resolve(doctorId: string, action: "approve" | "reject", note?: string) {
    if (!token) return;
    setDetailBusy(true);
    setActionErr(null);
    setMsg(null);
    try {
      await api.resolveVerification(token, doctorId, action, note);
      setRejectNote(null);
      setMsg(action === "approve" ? t("adminApproved") : t("adminRejected"));
      await load(token);
    } catch (e) {
      setActionErr(e instanceof ApiError ? e.message : t("errorGeneric"));
    } finally {
      setDetailBusy(false);
    }
  }

  async function sendPasswordReset() {
    if (!token || !selected) return;
    setDetailBusy(true);
    setActionErr(null);
    setMsg(null);
    try {
      const res = await api.adminPasswordReset(token, selected.id);
      if (res.emailed) {
        setMsg(t("adminResetEmailed").replace("{email}", res.emailTo ?? ""));
      } else {
        setActionErr(t(res.reason === "invalid_recipient" ? "adminResetNoEmail" : "adminResetNotSent"));
      }
    } catch (e) {
      setActionErr(e instanceof ApiError ? e.message : t("errorGeneric"));
    } finally {
      setDetailBusy(false);
    }
  }

  /** Admin "oculto": hide the doctor from the public (search, profile, booking) or show again. */
  async function setHidden(hidden: boolean) {
    if (!token || !selected) return;
    setDetailBusy(true);
    setActionErr(null);
    setMsg(null);
    try {
      await api.adminUpdateDoctor(token, selected.id, { hidden });
      setMsg(t(hidden ? "adminHiddenOn" : "adminHiddenOff"));
      await load(token);
    } catch (err) {
      setActionErr(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setDetailBusy(false);
    }
  }

  async function saveEmail(e: FormEvent) {
    e.preventDefault();
    if (!token || !selected) return;
    setDetailBusy(true);
    setActionErr(null);
    setMsg(null);
    try {
      await api.adminUpdateDoctor(token, selected.id, {
        email: emailDraft.trim(),
      });
      setMsg(t("adminEmailUpdated"));
      await load(token);
    } catch (err) {
      setActionErr(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setDetailBusy(false);
    }
  }

  function specialtyLabel(d: DoctorSummary): string {
    return lang === "es"
      ? d.specialtyNameEs ?? d.specialtyName
      : d.specialtyName;
  }

  if (!token) {
    return (
      <div className="page">
        <h1>{t("adminLogin")}</h1>
        <form className="card stack-form narrow" onSubmit={onLogin}>
          <label>
            {t("username")}
            <input
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          </label>
          <label>
            {t("password")}
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          {loginErr && <StatusMessage kind="error">{loginErr}</StatusMessage>}
          <button type="submit" className="btn btn-primary" disabled={loginBusy}>
            {loginBusy ? t("loading") : t("login")}
          </button>
        </form>
      </div>
    );
  }

  if (selected) {
    return (
      <div className="page">
        <div className="page-head">
          <div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setSelectedId(null)}
            >
              {t("adminBackToList")}
            </button>
            <h1 style={{ marginTop: "0.75rem" }}>{selected.name}</h1>
            <p className="muted small">
              {[selected.email ?? "—", selected.locationLabel].filter(Boolean).join(" · ")}
            </p>
          </div>
          <button type="button" className="btn btn-secondary" onClick={logout}>
            {t("logout")}
          </button>
        </div>

        {actionErr && <StatusMessage kind="error">{actionErr}</StatusMessage>}
        {msg && <StatusMessage kind="success">{msg}</StatusMessage>}

        <section className="card stack-form">
          <h2>{t("adminDoctorDetail")}</h2>
          <p>
            <strong>{t("exequaturNumber")}:</strong>{" "}
            {selected.exequaturNumber ?? "—"}
          </p>
          <p>
            <strong>{t("exequaturSpecialty")}:</strong>{" "}
            {selected.exequaturSpecialtyId
              ? `${selected.exequaturSpecialtyId} (${specialtyLabel(selected)})`
              : specialtyLabel(selected)}
          </p>
          <p>
            <strong>{t("status")}:</strong>{" "}
            <span
              className={
                selected.verificationStatus === "pending"
                  ? "badge badge-urgent"
                  : "badge"
              }
            >
              {verificationLabel(selected.verificationStatus, t)}
            </span>
          </p>
          <p>
            <strong>{t("adminPlan")}:</strong> {planLabel(selected, t)}
          </p>
          <p>
            <strong>{t("adminPlanStatus")}:</strong> {planStatusLabel(selected, t, lang)}
          </p>
          <p>
            <strong>{t("adminRenewal")}:</strong> {renewalLabel(selected, lang)}
          </p>
          <p>
            <strong>{t("adminVisibility")}:</strong>{" "}
            <span className={selected.publiclyVisible ? "badge" : "badge badge-inactive"}>
              {selected.publiclyVisible ? t("adminPublic") : t("adminInactive")}
            </span>
            {selected.hidden ? (
              <span className="badge badge-inactive" data-testid="admin-hidden-badge">{` ${t("adminHidden")}`}</span>
            ) : null}
          </p>
          <div
            className="row-actions"
            style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}
          >
            {canAdminApprove(selected.verificationStatus) && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={detailBusy}
                onClick={() => void resolve(selected.id, "approve")}
              >
                {t("approve")}
              </button>
            )}
            {(selected.verificationStatus === "pending" ||
              selected.verificationStatus === "verified") && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={detailBusy}
                onClick={() => setRejectNote("")}
              >
                {t("reject")}
              </button>
            )}
            {rejectNote !== null && (
              <form
                className="admin-facility__reject"
                data-testid="doctor-reject-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (rejectNote.trim()) void resolve(selected.id, "reject", rejectNote.trim());
                }}
              >
                <label>
                  {t("adminDoctorRejectReason")}
                  <input required maxLength={500} value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} />
                </label>
                <button type="submit" className="btn btn-primary btn-small" disabled={detailBusy || !rejectNote.trim()}>
                  {t("adminRejectConfirm")}
                </button>
                <button type="button" className="btn btn-secondary btn-small" onClick={() => setRejectNote(null)}>
                  {t("entryCancel")}
                </button>
              </form>
            )}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={detailBusy}
              onClick={() => void setHidden(!selected.hidden)}
            >
              {selected.hidden ? t("adminUnhide") : t("adminHide")}
            </button>
            <Link className="btn btn-secondary" to={`/doctors/${selected.id}`}>
              {t("viewPublicProfile")}
            </Link>
          </div>
        </section>

        <section className="card stack-form" style={{ marginTop: "1rem" }}>
          <h2>{t("adminChangeEmail")}</h2>
          <form onSubmit={saveEmail} className="stack-form">
            <label>
              {t("email")}
              <input
                type="email"
                value={emailDraft}
                onChange={(e) => setEmailDraft(e.target.value)}
                required
              />
            </label>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={detailBusy}
            >
              {t("adminSaveEmail")}
            </button>
          </form>
        </section>

        <section className="card stack-form" style={{ marginTop: "1rem" }}>
          <h2>{t("adminPasswordReset")}</h2>
          <p className="muted small">{t("adminPasswordResetHint")}</p>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={detailBusy}
            onClick={() => void sendPasswordReset()}
          >
            {t("adminSendReset")}
          </button>
        </section>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-head">
        <h1>
          {tab === "reports"
            ? t("adminTabReports")
            : tab === "log"
              ? t("adminTabLog")
              : tab === "facilities"
                ? t("adminFacilitiesTab")
                : tab === "accounts"
                  ? t("adminAccountsTab")
                  : tab === "audit"
                    ? t("adminAuditTab")
                    : tab === "users"
                      ? t("adminUsersTab")
                      : tab === "dependents18"
                        ? t("adminDep18Tab")
                        : t("adminDoctors")}
        </h1>
        <button type="button" className="btn btn-secondary" onClick={logout}>
          {t("logout")}
        </button>
      </div>

      <div className="admin-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "doctors"}
          className={tab === "doctors" ? "admin-tab is-active" : "admin-tab"}
          onClick={() => selectTab("doctors")}
        >
          {t("adminTabDoctors")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "reports"}
          className={tab === "reports" ? "admin-tab is-active" : "admin-tab"}
          onClick={() => selectTab("reports")}
        >
          {t("adminTabReports")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "log"}
          className={tab === "log" ? "admin-tab is-active" : "admin-tab"}
          onClick={() => selectTab("log")}
        >
          {t("adminTabLog")}
          {logBadge > 0 && (
            <span
              className="badge badge-urgent admin-tab__count"
              data-testid="admin-log-badge"
              title={fillTemplate(t("adminTabLogUnread"), { n: String(logBadge) })}
              aria-label={fillTemplate(t("adminTabLogUnread"), { n: String(logBadge) })}
            >
              {logBadge}
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "facilities"}
          className={tab === "facilities" ? "admin-tab is-active" : "admin-tab"}
          onClick={() => selectTab("facilities")}
        >
          {t("adminFacilitiesTab")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "accounts"}
          className={tab === "accounts" ? "admin-tab is-active" : "admin-tab"}
          onClick={() => selectTab("accounts")}
        >
          {t("adminAccountsTab")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "audit"}
          className={tab === "audit" ? "admin-tab is-active" : "admin-tab"}
          onClick={() => selectTab("audit")}
        >
          {t("adminAuditTab")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "users"}
          className={tab === "users" ? "admin-tab is-active" : "admin-tab"}
          onClick={() => selectTab("users")}
        >
          {t("adminUsersTab")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "dependents18"}
          className={tab === "dependents18" ? "admin-tab is-active" : "admin-tab"}
          onClick={() => selectTab("dependents18")}
        >
          {t("adminDep18Tab")}
        </button>
      </div>

      {tab === "dependents18" ? (
        <AdminDependents18Panel token={token} onAuthError={logout} />
      ) : tab === "users" ? (
        <AdminUsersPanel token={token} onAuthError={logout} />
      ) : tab === "audit" ? (
        <AdminAuditPanel token={token} onAuthError={logout} />
      ) : tab === "accounts" ? (
        <AdminAccountResetPanel token={token} onAuthError={logout} />
      ) : tab === "facilities" ? (
        <AdminFacilitiesPanel token={token} onAuthError={logout} />
      ) : tab === "reports" ? (
        <AdminReportsPanel token={token} onAuthError={logout} />
      ) : tab === "log" ? (
        <AdminEventsPanel
          key={logPreset.key}
          token={token}
          doctors={(rows ?? []).map((d) => ({ id: d.id, name: d.name }))}
          summary={eventsSummary}
          initialFilters={logPreset.filters}
          onAuthError={logout}
          onRefreshSummary={() => void loadSummary(token)}
          onSummary={setEventsSummary}
        />
      ) : (
      <>

      <SystemHealthCard
        health={health}
        summary={eventsSummary}
        error={healthErr}
        onSeeErrors={seeErrors}
      />

      {loading && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
      {actionErr && <StatusMessage kind="error">{actionErr}</StatusMessage>}
      {msg && <StatusMessage kind="success">{msg}</StatusMessage>}

      <section className="admin-urgent card" style={{ marginBottom: "1.25rem" }}>
        <div className="page-head" style={{ marginBottom: "0.5rem" }}>
          <h2 style={{ margin: 0, fontSize: "1.1rem" }}>
            {t(adminQueueTitleKey(FREE_MODE))}{" "}
            <span className="badge badge-urgent">{pending.length}</span>
          </h2>
        </div>
        {pending.length === 0 ? (
          <p className="muted small">{t("noPendingVerifications")}</p>
        ) : (
          <ul className="card-list">
            {pending.map((d) => (
              <li key={d.id} className="card admin-row-urgent">
                <button
                  type="button"
                  className="admin-row-btn"
                  onClick={() => setSelectedId(d.id)}
                >
                  <strong>{d.name}</strong>
                  {isMissingExequatur(d) ? (
                    <span className="badge badge-inactive" data-testid="admin-no-exequatur">{t("adminNoExequatur")}</span>
                  ) : (
                    !FREE_MODE && <span className="badge badge-urgent">{t("adminUrgent")}</span>
                  )}
                </button>
                <p className="muted small">
                  {t("exequaturNumber")}: {d.exequaturNumber ?? "—"} ·{" "}
                  {t("specialty")}: {specialtyLabel(d)}
                </p>
                <div
                  className="row-actions"
                  style={{ display: "flex", gap: "0.5rem" }}
                >
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void resolve(d.id, "approve")}
                  >
                    {t("approve")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setSelectedId(d.id)}
                  >
                    {t("adminViewDetail")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <h2 style={{ fontSize: "1.1rem" }}>{t("adminAllDoctors")}</h2>
      {!loading && rows && rows.length === 0 && (
        <p className="muted">{t("adminNoDoctors")}</p>
      )}
      <div className="admin-table-wrap">
        <table className="admin-table admin-table--cards">
          <thead>
            <tr>
              <th>{t("fullName")}</th>
              <th>{t("email")}</th>
              <th>{t("specialty")}</th>
              <th>{t("location")}</th>
              <th>{t("adminPlan")}</th>
              <th>{t("adminPlanStatus")}</th>
              <th>{t("adminRenewal")}</th>
              <th>{t("adminVerification")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {(rows ?? []).map((d) => (
              <tr
                key={d.id}
                className={
                  d.verificationStatus === "pending"
                    ? "admin-row-pending"
                    : undefined
                }
              >
                <td data-label={t("fullName")} className="admin-td-name">{d.name}</td>
                <td data-label={t("email")}>{d.email ?? "—"}</td>
                <td data-label={t("specialty")}>{specialtyLabel(d)}</td>
                <td data-label={t("location")}>{d.locationLabel ?? "—"}</td>
                <td data-label={t("adminPlan")}>{planLabel(d, t)}</td>
                <td data-label={t("adminPlanStatus")}>
                  <span className={d.publiclyVisible ? "badge" : "badge badge-inactive"}>
                    {planStatusLabel(d, t, lang)}
                  </span>
                  {!d.publiclyVisible ? (
                    <span className="muted small">{` · ${t("adminInactive")}`}</span>
                  ) : null}
                </td>
                <td data-label={t("adminRenewal")}>{renewalLabel(d, lang)}</td>
                <td data-label={t("adminVerification")}>
                  {d.verificationStatus === "pending" && !FREE_MODE ? (
                    <span className="badge badge-urgent">{t("adminUrgent")}</span>
                  ) : (
                    <span className="badge">
                      {verificationLabel(d.verificationStatus, t)}
                    </span>
                  )}
                </td>
                <td className="td-actions">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setSelectedId(d.id)}
                  >
                    {t("adminViewDetail")}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </>
      )}
    </div>
  );
}
