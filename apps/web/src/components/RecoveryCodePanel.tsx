/**
 * Doctor generates the single-use claim code for a patient profile.
 */
import { useEffect, useState } from "react";
import { ApiError } from "../api/client";
import { emrApi } from "../api/emr";
import { useI18n } from "../i18n/context";
import { formatDate } from "../utils/formatTime";
import type { RecoveryCodeResult } from "../utils/emr";
import { StatusMessage } from "./StatusMessage";
import { Icon } from "./Icon";

/**
 * Doctor view of a patient: "Generar código de recuperación". The code is shown
 * ONCE (the API only keeps a hash) with a printable slip; generating a new one
 * invalidates the previous code. The API logs who generated it.
 */
export function RecoveryCodePanel({ token, patientId, claimed }: { token: string; patientId: string; claimed: boolean }) {
  const { t, lang } = useI18n();
  const [result, setResult] = useState<RecoveryCodeResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Never keep a code around when switching patients.
  useEffect(() => {
    setResult(null);
    setError(null);
  }, [patientId]);

  async function generate() {
    if (!window.confirm(t("recoveryCodeConfirm"))) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await emrApi.generateRecoveryCode(token, patientId));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  function print() {
    document.body.classList.add("printing-slip");
    const done = () => {
      document.body.classList.remove("printing-slip");
      window.removeEventListener("afterprint", done);
    };
    window.addEventListener("afterprint", done);
    window.print();
    // Browsers without afterprint (or a blocking print dialog that already returned).
    setTimeout(done, 1000);
  }

  return (
    <section className="card recovery-code" aria-label={t("recoveryCodeTitle")} data-testid="recovery-code">
      {!claimed && (
        <p className="unclaimed-note">
          <span className="badge badge-warn">{t("unclaimedBadge")}</span> <span className="muted small">{t("unclaimedNote")}</span>
        </p>
      )}
      {!result && (
        <button type="button" className="btn btn-secondary btn-small" disabled={busy} onClick={() => void generate()}>
          <Icon name="key" /> {busy ? t("loading") : t("recoveryCodeButton")}
        </button>
      )}
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {result && (
        <>
          <div className="recovery-slip" data-testid="recovery-slip">
            <h3 className="section-title">{t("recoveryCodeSlipTitle")}</h3>
            <p>
              <strong>{result.patientName}</strong> · {t("cedula")} {result.cedula}
            </p>
            <p className="recovery-slip__code" data-testid="recovery-code-value">
              {result.code}
            </p>
            <p className="small">{t("recoveryCodeExpires").replace("{date}", formatDate(result.expiresAt.slice(0, 10), lang))}</p>
            <p className="small">{result.purpose === "claim" ? t("recoveryCodeSlipClaim") : t("recoveryCodeSlipRecovery")}</p>
            <p className="small muted">{t("recoveryCodeSlipKeep")}</p>
          </div>
          <p className="muted small">{t("recoveryCodeOnce")}</p>
          <div className="form-actions">
            <button type="button" className="btn btn-primary btn-small" onClick={print}>
              <Icon name="printer" /> {t("recoveryCodePrint")}
            </button>
            <button type="button" className="btn btn-secondary btn-small" onClick={() => setResult(null)}>
              {t("recoveryCodeHide")}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
