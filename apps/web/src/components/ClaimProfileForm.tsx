/**
 * Patient enters the doctor-generated claim code to take over a profile created by a doctor.
 */
import { useState, type FormEvent } from "react";
import { ApiError } from "../api/client";
import { emrApi, termsConsent } from "../api/emr";
import { TermsCheckbox } from "./TermsCheckbox";
import { useI18n } from "../i18n/context";
import { normalizeCedula, normalizeRecoveryCode, type AccountAuthResponse } from "../utils/emr";
import { StatusMessage } from "./StatusMessage";

/**
 * Patient side of the claim / recovery code:
 *  - "signup": the cédula entered at sign-up already has a profile. We only say so
 *    (nothing more), ask for the code, then email + password.
 *  - "recovery": lost access to a claimed account (e.g. old email): cédula + code,
 *    then the new email + password (older sessions are signed out by the API).
 */
export function ClaimProfileForm({
  mode,
  initialCedula = "",
  initialEmail = "",
  onDone,
  onCancel,
}: {
  mode: "signup" | "recovery";
  initialCedula?: string;
  initialEmail?: string;
  onDone: (res: AccountAuthResponse) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [cedula, setCedula] = useState(initialCedula);
  const [code, setCode] = useState("");
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [reservationToken, setReservationToken] = useState("");
  const [purpose, setPurpose] = useState<"claim" | "recovery" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onVerify(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!normalizeCedula(cedula)) return setError(t("cedulaInvalid"));
    if (!normalizeRecoveryCode(code)) return setError(t("claimInvalidFormat"));
    setBusy(true);
    try {
      const r = await emrApi.patientClaimVerify(cedula, code, reservationToken || undefined);
      setReservationToken(r.reservationToken);
      setPurpose(r.purpose);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  async function onClaim(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (!acceptTerms) {
        setError(t("termsRequired"));
        return;
      }
      onDone(await emrApi.patientClaim({ cedula, code, email, password, reservationToken, ...termsConsent() }));
    } catch (err) {
      if (err instanceof ApiError && (err.code === "INVALID_CLAIM_CODE" || err.status === 429)) setPurpose(null);
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    setBusy(true);
    try {
      if (reservationToken) await emrApi.patientClaimRelease(cedula, reservationToken);
      onCancel();
    } catch (err) { setError(err instanceof ApiError ? err.message : t("errorGeneric")); }
    finally { setBusy(false); }
  }

  return (
    <div className="card stack-form narrow claim-form" data-testid="claim-form">
      {mode === "signup" ? (
        <p className="claim-notice" role="status">
          <strong>{t("claimTitle")}</strong>
        </p>
      ) : (
        <h2 className="section-title">{t("recoverTitle")}</h2>
      )}
      {!purpose ? (
        <form className="stack-form" onSubmit={onVerify}>
          <p className="muted small">{mode === "signup" ? t("claimHelp") : t("recoverHelp")}</p>
          {mode === "recovery" && (
            <label>
              {t("cedula")}
              <input required inputMode="numeric" placeholder="001-1234567-8" maxLength={13} value={cedula} onChange={(e) => setCedula(e.target.value)} />
            </label>
          )}
          <label>
            {t("claimCode")}
            <input
              required
              maxLength={20}
              placeholder="XXXXX-XXXXX"
              autoComplete="one-time-code"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
          {error && <StatusMessage kind="error">{error}</StatusMessage>}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? t("loading") : t("claimContinue")}
          </button>
          <p className="muted small">{t("claimNoCode")}</p>
        </form>
      ) : (
        <form className="stack-form" onSubmit={onClaim}>
          <StatusMessage kind="success">{purpose === "claim" ? t("claimCredsClaim") : t("claimCredsRecovery")}</StatusMessage>
          <label>
            {t("email")}
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
          </label>
          <label>
            {t("password")}
            <input type="password" required minLength={10} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
          </label>
          <p className="muted small">{t("passwordPolicyHint")}</p>
          <TermsCheckbox kind="patient" checked={acceptTerms} onChange={setAcceptTerms} />
          {error && <StatusMessage kind="error">{error}</StatusMessage>}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? t("loading") : t("claimSubmit")}
          </button>
        </form>
      )}
      <button type="button" className="btn btn-secondary" onClick={() => void cancel()} disabled={busy}>
        {t("back")}
      </button>
    </div>
  );
}
