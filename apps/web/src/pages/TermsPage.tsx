/**
 * Terms pages.
 */
import { LegalPage } from "../components/LegalDoc";
import { consentWithAdenda } from "../legal/adenda";
import { INST_TERMS_MD } from "../legal/instituciones";
import { PATIENT_CONSENT_MD, PROVIDER_TERMS_MD, TERMS_MD } from "../legal/texts";

/** Enlace visible al anexo de pagos (forma parte de los Términos). */
const TERMS_ANNEX_NOTE =
  "\n**Anexo de pagos.** Forman parte de estos Términos las [Cláusulas de Precios y Renovación](/terminos-pagos), la [Política de Reembolso y Cancelación](/reembolsos), la [Política de Seguridad de Pagos](/seguridad-pagos) y la [Política de Entrega](/entrega).\n";

/** Terms of service. */
export function TermsPage() {
  return <LegalPage md={TERMS_MD + TERMS_ANNEX_NOTE} />;
}

/** Provider terms. */
export function ProviderTermsPage() {
  return <LegalPage md={PROVIDER_TERMS_MD} />;
}

/** Patient consent. */
export function PatientConsentPage() {
  return <LegalPage md={consentWithAdenda(PATIENT_CONSENT_MD)} />;
}

/** /terminos-instituciones — Términos para Instituciones v1.0 (texto exacto de Compliance). */
export function InstitutionTermsPage() {
  return <LegalPage md={INST_TERMS_MD} />;
}
