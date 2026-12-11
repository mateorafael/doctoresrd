/**
 * Forgot-password form.
 */
import { useState, type FormEvent } from "react";
import { emrApi } from "../api/emr";
import { ApiError } from "../api/client";
import { useI18n } from "../i18n/context";
import { StatusMessage } from "./StatusMessage";

type ForgotAccountType = "patient" | "doctor" | "pharmacy" | "laboratory";

/**
 * "Olvidé mi contraseña": asks for the account email and requests a reset link.
 * The API always answers the same way (it never says whether the account exists),
 * so the confirmation is generic too.
 */
export function ForgotPasswordForm({
  accountType,
  initialEmail = "",
  onBack,
}: {
  accountType: ForgotAccountType;
  initialEmail?: string;
  onBack: () => void;
}) {
  const { t } = useI18n();
  const [email, setEmail] = useState(initialEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await emrApi.requestPasswordReset(accountType, email.trim());
      setSent(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card stack-form narrow" aria-labelledby="forgot-title" data-testid="forgot-password">
      <h2 id="forgot-title">{t("forgotTitle")}</h2>
      {sent ? (
        <>
          <StatusMessage kind="success">{t("forgotSent")}</StatusMessage>
          <button type="button" className="btn btn-primary" onClick={onBack}>
            {t("forgotBack")}
          </button>
        </>
      ) : (
        <form className="stack-form" onSubmit={onSubmit} aria-labelledby="forgot-title">
          <p className="muted small">{t("forgotHelp")}</p>
          <label>
            {t("email")}
            <input
              type="email"
              required
              maxLength={254}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          </label>
          {error && <StatusMessage kind="error">{error}</StatusMessage>}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? t("loading") : t("forgotSubmit")}
          </button>
          <button type="button" className="btn btn-secondary" onClick={onBack}>
            {t("forgotBack")}
          </button>
        </form>
      )}
    </section>
  );
}
