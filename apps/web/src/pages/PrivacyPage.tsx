import { LegalPage } from "../components/LegalDoc";
import { PRIVACY_MD } from "../legal/texts";

export const PRIVACY_CONTACT_EMAIL = "privacidad@doctoresrd.com";

export function PrivacyPage() {
  return <LegalPage md={PRIVACY_MD} />;
}
