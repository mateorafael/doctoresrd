/**
 * Admin list of problem reports.
 */
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, type AdminProblemReport } from "../api/client";
import { useI18n } from "../i18n/context";
import { fillTemplate } from "../utils/bookingCancel";
import { problemReportTypeLabel } from "../utils/problemReports";
import { safeHttpUrl } from "../utils/security";
import { StatusMessage } from "./StatusMessage";
import { formatDrDateTime } from "../utils/drTime";

/** Report time in Dominican time (12-hour), whatever the admin's own zone. */
function formatReportDate(iso: string, lang: "es" | "en"): string {
  return formatDrDateTime(iso, lang);
}

type ViewProps = {
  reports: AdminProblemReport[];
  busyId: string | null;
  onToggle: (report: AdminProblemReport) => void;
};

/** Presentational list (newest first as returned by the API). */
export function AdminReportsList({ reports, busyId, onToggle }: ViewProps) {
  const { t, lang } = useI18n();
  if (reports.length === 0) {
    return <p className="muted">{t("adminReportsEmpty")}</p>;
  }
  return (
    <ul className="card-list admin-reports">
      {reports.map((r) => (
        <li
          key={r.id}
          className={`card admin-report${r.resolved ? " admin-report--resolved" : ""}`}
        >
          <div className="admin-report__head">
            <strong>{problemReportTypeLabel(r.type, lang)}</strong>
            <span className={r.resolved ? "badge" : "badge badge-urgent"}>
              {r.resolved ? t("adminReportStatusResolved") : t("adminReportStatusOpen")}
            </span>
            <span className="muted small admin-report__date">
              {formatReportDate(r.createdAt, lang)}
            </span>
          </div>
          <p className="admin-report__desc">{r.description}</p>
          <dl className="admin-report__meta small">
            <div>
              <dt>{t("adminReportEmail")}</dt>
              <dd>
                {r.contactEmail ? (
                  <a href={`mailto:${r.contactEmail}`}>{r.contactEmail}</a>
                ) : (
                  "—"
                )}
              </dd>
            </div>
            <div>
              <dt>{t("adminReportPage")}</dt>
              <dd>
                {r.pageUrl && safeHttpUrl(r.pageUrl) ? (
                  <a href={safeHttpUrl(r.pageUrl)!} target="_blank" rel="noopener noreferrer">
                    {r.pageUrl}
                  </a>
                ) : (
                  r.pageUrl || "—"
                )}
              </dd>
            </div>
            {r.userId && (
              <div>
                <dt>{t("adminReportUser")}</dt>
                <dd>
                  {r.userId} ({r.userRole})
                </dd>
              </div>
            )}
            {r.userAgent && (
              <div>
                <dt>{t("adminReportBrowser")}</dt>
                <dd className="muted">{r.userAgent}</dd>
              </div>
            )}
            <div>
              <dt>{t("adminReportNotice")}</dt>
              <dd className="muted">
                {r.emailSent ? t("adminReportEmailSent") : t("adminReportEmailNotSent")}
              </dd>
            </div>
          </dl>
          <label className="admin-report__toggle">
            <input
              type="checkbox"
              checked={r.resolved}
              disabled={busyId === r.id}
              onChange={() => onToggle(r)}
            />
            {t("adminReportStatusResolved")}
          </label>
        </li>
      ))}
    </ul>
  );
}

/** Admin "Reportes": loads /admin/reports and toggles resolved. */
export function AdminReportsPanel({
  token,
  onAuthError,
}: {
  token: string;
  onAuthError: () => void;
}) {
  const { t } = useI18n();
  const [reports, setReports] = useState<AdminProblemReport[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleError = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        onAuthError();
        return;
      }
      setError(e instanceof ApiError ? e.message : t("errorGeneric"));
    },
    [onAuthError, t]
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setReports(await api.listAdminReports(token));
    } catch (e) {
      handleError(e);
    } finally {
      setLoading(false);
    }
  }, [token, handleError]);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggle(report: AdminProblemReport) {
    setBusyId(report.id);
    setError(null);
    try {
      const updated = await api.setAdminReportResolved(token, report.id, !report.resolved);
      setReports((list) => (list ?? []).map((r) => (r.id === updated.id ? updated : r)));
    } catch (e) {
      handleError(e);
    } finally {
      setBusyId(null);
    }
  }

  const openCount = (reports ?? []).filter((r) => !r.resolved).length;

  return (
    <section>
      <div className="page-head" style={{ marginBottom: "0.5rem" }}>
        <h2 style={{ margin: 0, fontSize: "1.1rem" }}>
          {t("adminReportsTitle")}{" "}
          {reports && (
            <span className={openCount ? "badge badge-urgent" : "badge"}>
              {fillTemplate(t("adminReportsOpenCount"), { n: String(openCount) })}
            </span>
          )}
        </h2>
        <button type="button" className="btn btn-secondary" onClick={() => void load()}>
          {t("retry")}
        </button>
      </div>
      {loading && !reports && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {reports && <AdminReportsList reports={reports} busyId={busyId} onToggle={(r) => void toggle(r)} />}
    </section>
  );
}
