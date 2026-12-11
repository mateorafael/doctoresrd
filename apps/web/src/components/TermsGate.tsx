/**
 * Asks a logged-in doctor / paciente / farmacia / laboratorio to accept the
 * current Términos de uso + Política de privacidad when LEGAL_VERSION changed
 * since they last accepted (or they never did, e.g. accounts created before the
 * checkbox existed). Blocks the app behind a modal until accepted or signed out.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useDialogFocus } from "./useDialogFocus";
import { Link, useLocation } from "react-router-dom";
import { LEGAL_CHANGED_DOCS } from "../legal/pagos";
import { emrApi } from "../api/emr";
import { clearDoctorSession, getDoctorToken } from "../auth/doctorSession";
import { clearAccountSession, getAccountToken } from "../auth/accountSession";
import { useI18n } from "../i18n/context";
import { StatusMessage } from "./StatusMessage";
import { TermsCheckbox } from "./TermsCheckbox";

/** Legal pages (to read what is being accepted) and /login (so signing in as someone else is never blocked). */
const EXEMPT_PATHS = ["/terminos", "/privacidad", "/terminos-proveedores", "/consentimiento", "/login", "/terminos-pagos", "/reembolsos", "/seguridad-pagos", "/entrega"];

/** Dialog to accept new terms. */
export function TermsGateView({
  onAccept,
  onLogout,
  busy,
  error,
  canAccept = true,
  onRetry,
}: {
  onAccept: () => void;
  onLogout: () => void;
  busy: boolean;
  error: string | null;
  canAccept?: boolean;
  onRetry?: () => void;
}) {
  const { t } = useI18n();
  const [checked, setChecked] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogRef);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (canAccept && checked && !busy) onAccept();
  }
  return (
    <div ref={dialogRef} className="terms-gate" role="dialog" aria-modal="true" aria-labelledby="terms-gate-title" data-testid="terms-gate">
      <form className="card terms-gate__card stack-form" onSubmit={submit}>
        <h2 id="terms-gate-title">{canAccept ? t("termsGateTitle") : "Comprobación de acceso"}</h2>
        <p>{canAccept ? t("termsGateBody") : "Necesitamos comprobar la aceptación de los Términos de uso para continuar."}</p>
        {canAccept && (
          <>
            <p className="muted small">{t("termsGateChanged")}</p>
            <ul className="terms-gate__docs" data-testid="terms-gate-docs">
              {LEGAL_CHANGED_DOCS.map((d) => (
                <li key={d.path}><Link to={d.path} target="_blank" rel="noopener">{d.label}</Link></li>
              ))}
            </ul>
            <TermsCheckbox checked={checked} onChange={setChecked} />
          </>
        )}
        {error && <StatusMessage kind="error">{error}</StatusMessage>}
        {canAccept ? <button type="submit" className="btn btn-primary" disabled={!checked || busy}>
          {busy ? t("loading") : t("termsGateAccept")}
        </button> : <button type="button" className="btn btn-primary" disabled={busy} onClick={onRetry}>
          {busy ? t("loading") : "Volver a intentar"}
        </button>}
        <button type="button" className="btn btn-secondary" onClick={onLogout}>
          {t("termsGateLogout")}
        </button>
      </form>
    </div>
  );
}

type TermsPhase = "checking" | "accepted" | "required" | "unavailable";
/** A failed query is never evidence of consent. Keep business screens blocked. */
export async function queryTermsGate(check: () => Promise<{ accepted: boolean }>): Promise<TermsPhase> {
  try { return (await check()).accepted === true ? "accepted" : "required"; }
  catch { return "unavailable"; }
}

/** Shows the dialog when the logged-in user hasn't accepted the current terms. */
export function TermsGate({ sessionKey }: { sessionKey: string | null }) {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const [status, setStatus] = useState<{ token: string; sessionKey: string | null; phase: TermsPhase } | null>(null);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const token = getDoctorToken() ?? getAccountToken();

  // Bind consent to this exact login. A previous accepted session must not
  // unlock a new session even for the render before its effect runs.
  const phase = status?.token === token && status?.sessionKey === sessionKey ? status.phase : "checking";
  useEffect(() => {
    setError(null);
    if (!token) { setStatus(null); return; }
    setStatus({ token, sessionKey, phase: "checking" });
    let live = true;
    void queryTermsGate(() => emrApi.termsStatus(token)).then((next) => {
      if (!live) return;
      setStatus({ token, sessionKey, phase: next });
      if (next === "unavailable") setError("No pudimos comprobar la aceptación de los Términos. Vuelve a intentarlo.");
    });
    return () => { live = false; };
  }, [token, sessionKey, retry]);

  if (phase === "accepted" || !token || EXEMPT_PATHS.includes(pathname)) return null;

  async function accept() {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      await emrApi.termsAccept(token);
      setStatus((current) => current?.token === token && current.sessionKey === sessionKey ? { ...current, phase: "accepted" } : current);
    } catch {
      setError(t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <TermsGateView
      key={phase === "required" ? "required" : "checking"}
      busy={busy || phase === "checking"}
      canAccept={phase === "required"}
      onRetry={() => setRetry((n) => n + 1)}
      error={error}
      onAccept={() => void accept()}
      onLogout={() => {
        clearDoctorSession();
        clearAccountSession();
        setStatus(null);
      }}
    />
  );
}
