/**
 * Version of the legal texts (Términos de uso + Política de privacidad) that
 * accounts accept. Bump it when either text changes materially: every existing
 * account is asked to accept again on its next login.
 */
export const LEGAL_VERSION = "1.5";

/** Legal operator name (no company is registered). */
export const LEGAL_OPERATOR_NAME = "Rafael Mateo, persona física";

/** Domicilio of the operator, shown on /privacidad and /terminos. */
export const LEGAL_OPERATOR_ADDRESS =
  "Los Jardines Metropolitanos, Callejón 10, Casa 9, Santiago, República Dominicana";

/** @deprecated El RNC ahora se publica (business.ts, PUBLIC_RNC). Se conserva por compatibilidad. */
export const LEGAL_OPERATOR_RNC_NOTE = "disponible a solicitud";

/** True when the account must (re)accept the current terms. */
export function needsTermsAcceptance(acceptedVersion: string | null | undefined): boolean {
  return acceptedVersion !== LEGAL_VERSION;
}
