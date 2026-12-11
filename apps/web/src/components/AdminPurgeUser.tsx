/**
 * Admin: "Eliminar usuario completamente" — danger zone + confirmation modal.
 * The API re-checks the typed confirmation (name / cédula / email) and audit-logs first.
 */
import { useEffect, useRef, useState } from "react";
import { ApiError } from "../api/client";
import { emrApi, type AdminPurgePreview, type AdminUserDetail } from "../api/emr";
import { useI18n } from "../i18n/context";
import { StatusMessage } from "./StatusMessage";

/** Lowercase, trimmed, single spaces (for the typed-name confirmation). */
function norm(s: string): string {
  return s.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
}

/** Mirrors the server: name, email or cédula (digits or formatted). */
export function purgeConfirmationOk(detail: Pick<AdminUserDetail, "name" | "email" | "cedula">, typed: string): boolean {
  const t = norm(typed);
  if (!t) return false;
  const digits = typed.replace(/\D/g, "");
  const accepted = [detail.name, detail.email ?? "", detail.cedula ?? ""].filter(Boolean).map(norm);
  const acceptedDigits = detail.cedula ? detail.cedula.replace(/\D/g, "") : "";
  return accepted.includes(t) || (digits.length === 11 && digits === acceptedDigits);
}

/** Full user deletion: shows what will be removed and requires typing the user's name. */
export function AdminPurgeUser({
  token,
  detail,
  onDeleted,
  onAuthError,
}: {
  token: string;
  detail: AdminUserDetail;
  onDeleted: () => void;
  onAuthError: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<AdminPurgePreview | null>(null);
  const [typed, setTyped] = useState("");
  const [withDeps, setWithDeps] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setPreview(null);
    emrApi
      .adminUserPurgePreview(token, detail.type, detail.id)
      .then((p) => live && setPreview(p))
      .catch((e) => {
        if (!live) return;
        if (e instanceof ApiError && e.status === 401) return onAuthError();
        setError(e instanceof ApiError ? e.message : t("errorGeneric"));
      });
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) close();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      live = false;
      window.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function close() {
    setOpen(false);
    setTyped("");
    setWithDeps(false);
    setError(null);
  }

  const deps = preview?.dependents ?? [];
  const needsDeps = detail.type === "patient" && deps.length > 0;
  const ready = purgeConfirmationOk(detail, typed) && (!needsDeps || withDeps) && !busy;

  async function run() {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await emrApi.adminUserPurge(token, detail.type, detail.id, { confirm: typed, deleteDependents: needsDeps && withDeps });
      onDeleted();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return onAuthError();
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
      setBusy(false);
    }
  }

  return (
    <div className="card stack-form narrow purge-zone" data-testid="purge-zone">
      <p className="muted small">{t("adminPurgeHelp")}</p>
      <button type="button" className="btn btn-danger" data-testid="purge-open" onClick={() => setOpen(true)}>
        {t("adminPurgeButton")}
      </button>
      {open && (
        <div className="report-overlay" onMouseDown={(e) => e.target === e.currentTarget && !busy && close()}>
          <div className="report-dialog purge-dialog" role="alertdialog" aria-modal="true" aria-labelledby="purge-title" data-testid="purge-dialog">
            <div className="report-dialog__head">
              <h2 id="purge-title">{t("adminPurgeTitle")}</h2>
              <button type="button" className="report-dialog__close" onClick={close} disabled={busy} aria-label={t("adminPurgeCancel")}>
                ×
              </button>
            </div>
            <div className="stack-form">
              <p>
                <strong>{detail.name}</strong>
              </p>
              <p className="purge-dialog__warn">{t("adminPurgeWarn")}</p>
              {detail.type === "doctor" && <p className="purge-dialog__warn">{t("adminPurgeDoctorWarn")}</p>}
              {preview && <p className="muted small">{t("adminPurgeCounts").replace("{bookings}", String(preview.counts.bookings)).replace("{reviews}", String(preview.counts.reviews))}</p>}
              {needsDeps && (
                <>
                  <p className="small">{t("adminPurgeDependents").replace("{n}", String(deps.length))}</p>
                  <ul className="small">
                    {deps.map((d) => (
                      <li key={d.id}>{d.name}</li>
                    ))}
                  </ul>
                  <label className="record-form__check">
                    <input type="checkbox" data-testid="purge-deps" checked={withDeps} onChange={(e) => setWithDeps(e.target.checked)} /> {t("adminPurgeDependentsAlso")}
                  </label>
                </>
              )}
              <label>
                {t("adminPurgeType")}
                <input ref={inputRef} type="text" autoComplete="off" data-testid="purge-confirm-input" value={typed} onChange={(e) => setTyped(e.target.value)} />
              </label>
              {error && <StatusMessage kind="error">{error}</StatusMessage>}
              <div className="purge-dialog__actions">
                <button type="button" className="btn btn-secondary" onClick={close} disabled={busy}>
                  {t("adminPurgeCancel")}
                </button>
                <button type="button" className="btn btn-danger-solid" data-testid="purge-confirm" disabled={!ready} onClick={() => void run()}>
                  {busy ? t("adminPurgeWorking") : t("adminPurgeConfirm")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
