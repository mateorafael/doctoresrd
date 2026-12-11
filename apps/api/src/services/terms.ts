/**
 * Términos de uso + Política de privacidad acceptance.
 * Every account-creation path (doctor, paciente, claim of a doctor-created
 * profile, farmacia, laboratorio) must send `acceptTerms: true` (an explicit,
 * unchecked-by-default checkbox in the UI); the accepted LEGAL_VERSION and the
 * time are stored on the account. When LEGAL_VERSION changes, GET /auth/terms
 * reports `accepted: false` and the web asks the user to accept again.
 */
import type { Response } from "express";
import { LEGAL_VERSION } from "@doctoresrd/shared";

/** Account fields for terms acceptance. */
export type TermsHolder = { termsVersion?: string | null; termsAcceptedAt?: string | null };

/** Validates the sign-up body; sends 400/409 and returns false when not accepted. */
export function checkTermsAccepted(body: Record<string, unknown> | undefined, res: Response): boolean {
  if (body?.acceptTerms !== true) {
    res.status(400).json({
      error: "Debes aceptar los Términos de uso y la Política de privacidad para crear la cuenta.",
      code: "TERMS_REQUIRED",
    });
    return false;
  }
  if (body.termsVersion !== undefined && body.termsVersion !== LEGAL_VERSION) {
    res.status(409).json({
      error: "Los Términos de uso o la Política de privacidad cambiaron. Recarga la página y acéptalos de nuevo.",
      code: "TERMS_OUTDATED",
      termsVersion: LEGAL_VERSION,
    });
    return false;
  }
  return true;
}

/** Stamps the current terms version and time. */
export function stampTerms(holder: TermsHolder | undefined, now: Date = new Date()): void {
  if (!holder) return;
  holder.termsVersion = LEGAL_VERSION;
  holder.termsAcceptedAt = now.toISOString();
}
