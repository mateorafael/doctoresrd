/**
 * /login?tipo=auxiliares — Profesionales Auxiliares sign in with the same layout as
 * every other role, against the staff auth backend (drd_staff cookie + CSRF header,
 * 2FA and lockouts enforced server-side by staffApi). Sessions stay separate.
 */
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useI18n } from "../i18n/context";
import { StatusMessage } from "../components/StatusMessage";
import { errorText, staffApi } from "./staffApi";

/** Auxiliar login form. */
export function StaffLoginForm({ onBack }: { onBack: () => void }) {
  const { t } = useI18n();
  const nav = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needsTotp, setNeedsTotp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const r = await staffApi.login(email, password, needsTotp ? code : undefined);
      if (r.needsTotp) {
        setNeedsTotp(true);
        return;
      }
      nav(r.needsContext ? "/auxiliares/contexto" : "/auxiliares", { replace: true });
    } catch (x) {
      setError(errorText(x));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page login-page">
      <h1>{t("auxLoginTitle")}</h1>
      <button type="button" className="btn btn-secondary btn-small role-back" onClick={onBack}>
        ← {t("roleBack")}
      </button>
      <form className="card stack-form narrow" onSubmit={onSubmit} aria-label={t("auxLoginTitle")}>
        <label>
          {t("email")}
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        </label>
        <label>
          {t("password")}
          <input type="password" required maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </label>
        {needsTotp ? (
          <label>
            {t("auxTotpLabel")}
            <input required inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
        ) : null}
        {error && <StatusMessage kind="error">{error}</StatusMessage>}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? t("loading") : t("login")}
        </button>
        <Link to="/auxiliares/recuperar" className="link-button small">
          {t("forgotLink")}
        </Link>
      </form>
    </div>
  );
}
