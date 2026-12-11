/**
 * EMR phase 3 — admin review of pharmacies and laboratories (hidden admin area,
 * /admin?tab=establecimientos). The admin checks the RNC on DGII's public lookup
 * (link + copy button) and the habilitación de Salud Pública, then approves or
 * rejects with a reason. Every decision is written to the access log by the API.
 * Phase 4: approving sets until when the verification is valid (default: one
 * year); expired ones show "Vencida" and can be renewed. The facility is emailed
 * the decision (when mail is configured on the API).
 */
import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../api/client";
import { emrApi, type AdminFacilityStatusFilter } from "../api/emr";
import { useI18n } from "../i18n/context";
import type { DictKey } from "../i18n/dict";
import { formatDrDate, formatDrDateTime } from "../utils/drTime";
import { DGII_RNC_LOOKUP_URL, type AdminFacilityRow } from "../utils/emr";
import { StatusMessage } from "./StatusMessage";
import { AdminResetResult, sendAdminAccountReset, type AdminResetOutcome } from "./AdminAccountResetPanel";

const STATUS_LABEL: Record<string, DictKey> = {
  pending: "licenseVerificationPending",
  verified: "licenseVerificationVerified",
  rejected: "licenseVerificationRejected",
  none: "licenseVerificationNone",
};
const SUB_LABEL: Record<string, DictKey> = {
  active: "subActive",
  none: "subNone",
  past_due: "subPastDue",
  canceled: "subCanceled",
};
const FILTERS: Array<{ id: AdminFacilityStatusFilter; label: DictKey }> = [
  { id: "pending", label: "adminFilterPending" },
  { id: "verified", label: "adminFilterVerified" },
  { id: "expired", label: "adminFilterExpired" },
  { id: "rejected", label: "adminFilterRejected" },
  { id: "all", label: "adminFilterAll" },
];

/** Default expiry offered when approving: same day next year (YYYY-MM-DD, local calendar). */
export function defaultLicenseUntilDay(now: Date = new Date()): string {
  const d = new Date(now.getFullYear() + 1, now.getMonth(), now.getDate());
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

type ListProps = {
  rows: AdminFacilityRow[];
  busyId: string | null;
  /** `until` = "YYYY-MM-DD" (valid through the end of that day, DR time). */
  onApprove: (row: AdminFacilityRow, until: string) => void;
  onReject: (row: AdminFacilityRow, note: string) => void;
  /** Optional: email the facility a password reset link. */
  onSendReset?: (row: AdminFacilityRow) => void;
};

/** Presentational list (also rendered in tests). */
export function AdminFacilitiesList({ rows, busyId, onApprove, onReject, onSendReset }: ListProps) {
  const { t, lang } = useI18n();
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [approving, setApproving] = useState<string | null>(null);
  const [until, setUntil] = useState(defaultLicenseUntilDay);
  const [copied, setCopied] = useState<string | null>(null);

  if (rows.length === 0) return <p className="muted">{t("adminFacilitiesEmpty")}</p>;

  async function copy(row: AdminFacilityRow) {
    try {
      await navigator.clipboard.writeText(row.rnc ?? "");
      setCopied(row.id);
      setTimeout(() => setCopied((c) => (c === row.id ? null : c)), 2000);
    } catch {
      /* clipboard blocked: the RNC is shown anyway */
    }
  }

  return (
    <ul className="admin-facilities">
      {rows.map((f) => {
        const busy = busyId === f.id;
        const statusKey: DictKey = f.licenseExpired
          ? "licenseVerificationExpired"
          : STATUS_LABEL[f.verificationStatus] ?? "licenseVerificationNone";
        const canApproveNow = f.verificationStatus !== "verified" || f.licenseExpired;
        return (
          <li key={f.id} className={`card admin-facility facility-verification--${f.verificationStatus}`} data-facility-id={f.id}>
            <div className="admin-facility__head">
              <strong>{f.name}</strong>
              <span className="badge">{t(f.kind === "pharmacy" ? "adminKindPharmacy" : "adminKindLab")}</span>
              <span className={`emr-status emr-status--${f.licenseExpired ? "expired" : f.verificationStatus}`}>{t(statusKey)}</span>
            </div>
            <dl className="admin-facility__ids small">
              <dt>RNC</dt>
              <dd>
                {f.rncFormatted ?? "—"}
                {f.rncKind && ` (${t(f.rncKind === "company" ? "adminRncCompany" : "adminRncPerson")})`}
              </dd>
              <dt>{t("facilityLicense")}</dt>
              <dd>{f.licenseNumber ?? "—"}</dd>
              <dt>{t("facilityRegistroMercantil").replace(/ \(.*\)$/, "")}</dt>
              <dd>{f.registroMercantil ?? "—"}</dd>
              <dt>{t("facilityAddress")}</dt>
              <dd>{[f.address, f.city].filter(Boolean).join(", ")}</dd>
              <dt>{t("phone")}</dt>
              <dd>{f.phone}</dd>
              <dt>{t("email")}</dt>
              <dd>
                <a href={`mailto:${f.email}`}>{f.email}</a>
              </dd>
              <dt>{t("adminFacilityPlan")}</dt>
              <dd>{t(SUB_LABEL[f.subscriptionStatus] ?? "subNone")}</dd>
              {f.verificationStatus === "verified" && (
                <>
                  <dt>{t("adminLicenseUntil")}</dt>
                  <dd className={f.licenseExpired ? "text-danger" : undefined} data-testid="license-until">
                    {f.licenseVerifiedUntil ? formatDrDate(f.licenseVerifiedUntil, lang, "medium") : "—"}
                  </dd>
                </>
              )}
            </dl>
            <p className="muted small">
              {t("adminRegistered").replace("{date}", formatDrDateTime(f.createdAt, lang))}
              {f.verifiedAt &&
                ` · ${t("adminVerifiedOn").replace("{date}", formatDrDateTime(f.verifiedAt, lang)).replace("{who}", f.verifiedBy ?? "admin")}`}
            </p>
            {f.verificationStatus === "rejected" && f.verificationNote && (
              <p className="record-note record-note--warn">{f.verificationNote}</p>
            )}
            <div className="admin-facility__actions">
              <a className="btn btn-secondary btn-small" href={DGII_RNC_LOOKUP_URL} target="_blank" rel="noopener noreferrer">
                {t("adminCheckDgii")} ↗
              </a>
              {f.rnc && (
                <button type="button" className="btn btn-secondary btn-small" onClick={() => void copy(f)}>
                  {copied === f.id ? t("adminCopied") : t("adminCopyRnc")}
                </button>
              )}
              {canApproveNow && approving !== f.id && (
                <button
                  type="button"
                  className="btn btn-primary btn-small"
                  disabled={busy || !f.canApprove}
                  title={f.canApprove ? undefined : t("adminMissingDocs")}
                  onClick={() => {
                    setUntil(defaultLicenseUntilDay());
                    setRejecting(null);
                    setApproving(f.id);
                  }}
                >
                  {t(f.licenseExpired ? "adminRenew" : "adminApprove")}
                </button>
              )}
              {f.verificationStatus !== "rejected" && rejecting !== f.id && (
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  disabled={busy}
                  onClick={() => {
                    setNote("");
                    setApproving(null);
                    setRejecting(f.id);
                  }}
                >
                  {t(f.verificationStatus === "verified" ? "adminRevoke" : "adminReject")}
                </button>
              )}
              {onSendReset && (
                <button type="button" className="btn btn-secondary btn-small" disabled={busy} onClick={() => onSendReset(f)}>
                  {t("adminFacilitySendReset")}
                </button>
              )}
              {!f.canApprove && <span className="small muted">{t("adminMissingDocs")}</span>}
              {approving === f.id && (
                <form
                  className="admin-facility__approve"
                  aria-label={t("adminApproveConfirm")}
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!until) return;
                    onApprove(f, until);
                    setApproving(null);
                  }}
                >
                  <label>
                    {t("adminApproveUntil")}
                    <input type="date" required value={until} onChange={(e) => setUntil(e.target.value)} />
                  </label>
                  <button type="submit" className="btn btn-primary btn-small" disabled={busy || !until}>
                    {t("adminApproveConfirm")}
                  </button>
                  <button type="button" className="btn btn-secondary btn-small" onClick={() => setApproving(null)}>
                    {t("entryCancel")}
                  </button>
                </form>
              )}
              {rejecting === f.id && (
                <form
                  className="admin-facility__reject"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!note.trim()) return;
                    onReject(f, note.trim());
                    setRejecting(null);
                  }}
                >
                  <label>
                    {t("adminRejectReason")}
                    <input required maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
                  </label>
                  <button type="submit" className="btn btn-primary btn-small" disabled={busy || !note.trim()}>
                    {t("adminRejectConfirm")}
                  </button>
                  <button type="button" className="btn btn-secondary btn-small" onClick={() => setRejecting(null)}>
                    {t("entryCancel")}
                  </button>
                </form>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Admin review of pharmacies and laboratories. */
export function AdminFacilitiesPanel({ token, onAuthError }: { token: string; onAuthError: () => void }) {
  const { t } = useI18n();
  const [filter, setFilter] = useState<AdminFacilityStatusFilter>("pending");
  const [rows, setRows] = useState<AdminFacilityRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resetOutcome, setResetOutcome] = useState<{ name: string; outcome: AdminResetOutcome } | null>(null);

  async function sendReset(row: AdminFacilityRow) {
    setBusyId(row.id);
    setResetOutcome(null);
    const r = await sendAdminAccountReset(token, row.kind, row.email, t("adminAccountNotFound"), t("errorGeneric"));
    setBusyId(null);
    if (r === "auth") return onAuthError();
    setResetOutcome({ name: row.name, outcome: r });
  }

  const load = useCallback(async () => {
    setError(null);
    try {
      setRows(await emrApi.adminFacilities(token, filter));
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) return onAuthError();
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    }
  }, [token, filter, onAuthError, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(row: AdminFacilityRow, action: "approve" | "reject", opts: { note?: string; licenseVerifiedUntil?: string }) {
    setBusyId(row.id);
    setError(null);
    try {
      await emrApi.adminFacilityVerification(token, row.id, action, opts);
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return onAuthError();
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section aria-labelledby="admin-facilities-title">
      <h2 id="admin-facilities-title" className="section-title">
        {t("adminFacilitiesTitle")}
      </h2>
      <p className="muted small">{t("adminFacilitiesHelp")}</p>
      <div className="admin-filter" role="group" aria-label={t("adminFacilitiesTitle")}>
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            className={filter === f.id ? "btn btn-primary btn-small" : "btn btn-secondary btn-small"}
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
          >
            {t(f.label)}
          </button>
        ))}
      </div>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {resetOutcome && (
        <div data-testid="facility-reset-result">
          <p className="small">
            <strong>{resetOutcome.name}</strong>
          </p>
          <AdminResetResult outcome={resetOutcome.outcome} />
        </div>
      )}
      {!rows && !error && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
      {rows && (
        <AdminFacilitiesList
          rows={rows}
          busyId={busyId}
          onApprove={(r, until) => void decide(r, "approve", { licenseVerifiedUntil: until })}
          onReject={(r, note) => void decide(r, "reject", { note })}
          onSendReset={(r) => void sendReset(r)}
        />
      )}
    </section>
  );
}
