/**
 * Version of the legal texts (Términos de uso + Política de privacidad) that
 * accounts accept. Bump it when either text changes materially: every existing
 * account is asked to accept again on its next login.
 */
export const LEGAL_VERSION = "1.1";

export const LEGAL_OPERATOR_NAME = "Rafael Mateo, persona física";

/** Domicilio of the operator, shown on /privacidad and /terminos. */
export const LEGAL_OPERATOR_ADDRESS =
  "Los Jardines Metropolitanos, Callejón 10, Casa 9, Santiago, República Dominicana";

/**
 * The operator's RNC is intentionally NOT published (owner's decision). Never put
 * the number in the code or on the site; the pages only say it is given on request.
 */
export const LEGAL_OPERATOR_RNC_NOTE = "disponible a solicitud";

/** True when the account must (re)accept the current terms. */
export function needsTermsAcceptance(acceptedVersion: string | null | undefined): boolean {
  return acceptedVersion !== LEGAL_VERSION;
}
