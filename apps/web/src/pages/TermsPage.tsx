import { LegalPage } from "../components/LegalDoc";
import { consentWithAdenda } from "../legal/adenda";
import { INST_TERMS_MD } from "../legal/instituciones";
import { PATIENT_CONSENT_MD, PROVIDER_TERMS_MD, TERMS_MD } from "../legal/texts";

export function TermsPage() {
  return <LegalPage md={TERMS_MD} />;
}

export function ProviderTermsPage() {
  return <LegalPage md={PROVIDER_TERMS_MD} />;
}

export function PatientConsentPage() {
  return <LegalPage md={consentWithAdenda(PATIENT_CONSENT_MD)} />;
}

/** /terminos-instituciones — Términos para Instituciones v1.0 (texto exacto de Compliance). */
export function InstitutionTermsPage() {
  return <LegalPage md={INST_TERMS_MD} />;
}
