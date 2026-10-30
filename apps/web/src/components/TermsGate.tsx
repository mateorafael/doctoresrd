/**
 * Asks a logged-in doctor / paciente / farmacia / laboratorio to accept the
 * current Términos de uso + Política de privacidad when LEGAL_VERSION changed
 * since they last accepted (or they never did, e.g. accounts created before the
 * checkbox existed). Blocks the app behind a modal until accepted or signed out.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useDialogFocus } from "./useDialogFocus";
import { useLocation } from "react-router-dom";
import { emrApi } from "../api/emr";
import { clearDoctorSession, getDoctorToken } from "../auth/doctorSession";
import { clearAccountSession, getAccountToken } from "../auth/accountSession";
import { useI18n } from "../i18n/context";
import { StatusMessage } from "./StatusMessage";
import { TermsCheckbox } from "./TermsCheckbox";

/** Legal pages (to read what is being accepted) and /login (so signing in as someone else is never blocked). */
const EXEMPT_PATHS = ["/terminos", "/privacidad", "/terminos-proveedores", "/consentimiento", "/login"];

export function TermsGateView({
  onAccept,
  onLogout,
  busy,
  error,
}: {
  onAccept: () => void;
  onLogout: () => void;
  busy: boolean;
  error: string | null;
}) {
  const { t } = useI18n();
  const [checked, setChecked] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogRef);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (checked) onAccept();
  }
  return (
    <div ref={dialogRef} className="terms-gate" role="dialog" aria-modal="true" aria-labelledby="terms-gate-title" data-testid="terms-gate">
      <form className="card terms-gate__card stack-form" onSubmit={submit}>
        <h2 id="terms-gate-title">{t("termsGateTitle")}</h2>
        <p>{t("termsGateBody")}</p>
        <TermsCheckbox checked={checked} onChange={setChecked} />
        {error && <StatusMessage kind="error">{error}</StatusMessage>}
        <button type="submit" className="btn btn-primary" disabled={!checked || busy}>
          {busy ? t("loading") : t("termsGateAccept")}
        </button>
        <button type="button" className="btn btn-secondary" onClick={onLogout}>
          {t("termsGateLogout")}
        </button>
      </form>
    </div>
  );
}

export function TermsGate({ sessionKey }: { sessionKey: string | null }) {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const [needs, setNeeds] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const token = getDoctorToken() ?? getAccountToken();

  useEffect(() => {
    setNeeds(false);
    if (!token) return;
    let live = true;
    emrApi
      .termsStatus(token)
      .then((s) => live && setNeeds(!s.accepted))
      .catch(() => undefined); // never block the app on a failed check
    return () => {
      live = false;
    };
  }, [token, sessionKey]);

  if (!needs || !token || EXEMPT_PATHS.includes(pathname)) return null;

  async function accept() {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      await emrApi.termsAccept(token);
      setNeeds(false);
    } catch {
      setError(t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <TermsGateView
      busy={busy}
      error={error}
      onAccept={() => void accept()}
      onLogout={() => {
        clearDoctorSession();
        clearAccountSession();
        setNeeds(false);
      }}
    />
  );
}
