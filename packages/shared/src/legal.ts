/**
 * Version of the legal texts (Términos de uso + Política de privacidad) that
 * accounts accept. Bump it when either text changes materially: every existing
 * account is asked to accept again on its next login.
 */
export const LEGAL_VERSION = "2026-10-09";

export const LEGAL_OPERATOR_NAME = "Mateo & Co., S.R.L.";

/** True when the account must (re)accept the current terms. */
export function needsTermsAcceptance(acceptedVersion: string | null | undefined): boolean {
  return acceptedVersion !== LEGAL_VERSION;
}
