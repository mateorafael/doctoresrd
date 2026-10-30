import { LegalPage } from "../components/LegalDoc";
import { PATIENT_CONSENT_MD, PROVIDER_TERMS_MD, TERMS_MD } from "../legal/texts";

export function TermsPage() {
  return <LegalPage md={TERMS_MD} />;
}

export function ProviderTermsPage() {
  return <LegalPage md={PROVIDER_TERMS_MD} />;
}

export function PatientConsentPage() {
  return <LegalPage md={PATIENT_CONSENT_MD} />;
}
