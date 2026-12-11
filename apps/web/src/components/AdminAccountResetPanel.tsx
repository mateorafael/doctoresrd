/**
 * Admin sends a password reset to an account.
 */
import { useState, type FormEvent } from "react";
import { emrApi } from "../api/emr";
import { ApiError } from "../api/client";
import { useI18n } from "../i18n/context";
import { StatusMessage } from "./StatusMessage";

type ResettableAccountType = "patient" | "doctor" | "pharmacy" | "laboratory";

/** How the reset went. */
export type AdminResetOutcome = { kind: "emailed"; emailTo: string } | { kind: "not_sent"; reason: string } | { kind: "error"; message: string };

/** Turns the API answer into what the admin sees. The reset link is never shown: it only goes to the user's inbox. */
export function describeAdminReset(res: { emailed?: boolean; emailTo?: string; reason?: string }): AdminResetOutcome {
  if (res.emailed) return { kind: "emailed", emailTo: res.emailTo ?? "" };
  return { kind: "not_sent", reason: res.reason ?? "send_failed" };
}

/** Sends the reset. */
export async function sendAdminAccountReset(
  token: string,
  accountType: ResettableAccountType,
  email: string,
  notFoundMessage: string,
  genericError: string
): Promise<AdminResetOutcome | "auth"> {
  try {
    return describeAdminReset(await emrApi.adminAccountPasswordReset(token, accountType, email));
  } catch (err) {
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) return "auth";
    if (err instanceof ApiError && err.status === 404) return { kind: "error", message: notFoundMessage };
    return { kind: "error", message: err instanceof ApiError ? err.message : genericError };
  }
}

/** Shows the outcome. */
export function AdminResetResult({ outcome }: { outcome: AdminResetOutcome }) {
  const { t } = useI18n();
  if (outcome.kind === "error") return <StatusMessage kind="error">{outcome.message}</StatusMessage>;
  if (outcome.kind === "emailed")
    return <StatusMessage kind="success">{t("adminResetEmailed").replace("{email}", outcome.emailTo)}</StatusMessage>;
  return (
    <StatusMessage kind="error">
      {t(outcome.reason === "invalid_recipient" ? "adminResetNoEmail" : "adminResetNotSent")}
    </StatusMessage>
  );
}

/** Admin "Cuentas" tab: send a password reset link to a patient / pharmacy / laboratory by email. */
export function AdminAccountResetPanel({ token, onAuthError }: { token: string; onAuthError: () => void }) {
  const { t } = useI18n();
  const [accountType, setAccountType] = useState<ResettableAccountType>("patient");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<AdminResetOutcome | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setOutcome(null);
    const r = await sendAdminAccountReset(token, accountType, email.trim(), t("adminAccountNotFound"), t("errorGeneric"));
    setBusy(false);
    if (r === "auth") return onAuthError();
    setOutcome(r);
  }

  return (
    <section aria-labelledby="admin-accounts-title">
      <h2 id="admin-accounts-title" className="section-title">
        {t("adminAccountResetTitle")}
      </h2>
      <p className="muted small">{t("adminAccountResetHelp")}</p>
      <form className="card stack-form narrow" onSubmit={onSubmit} aria-labelledby="admin-accounts-title">
        <label>
          {t("adminAccountType")}
          <select value={accountType} onChange={(e) => setAccountType(e.target.value as ResettableAccountType)}>
            <option value="patient">{t("roleCardPatient")}</option>
            <option value="doctor">{t("roleCardDoctor")}</option>
            <option value="pharmacy">{t("roleCardPharmacy")}</option>
            <option value="laboratory">{t("roleCardLab")}</option>
          </select>
        </label>
        <label>
          {t("adminAccountEmail")}
          <input
            type="email"
            required
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
        </label>
        <button type="submit" className="btn btn-primary" disabled={busy || !email.trim()}>
          {busy ? t("loading") : t("adminSendReset")}
        </button>
        {outcome && <AdminResetResult outcome={outcome} />}
      </form>
    </section>
  );
}
