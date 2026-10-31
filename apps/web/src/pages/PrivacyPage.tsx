import { LegalPage } from "../components/LegalDoc";
import { PRIVACY_MD } from "../legal/texts";
import { privacyWithAdenda } from "../legal/adenda";

export const PRIVACY_CONTACT_EMAIL = "privacidad@doctoresrd.com";

export function PrivacyPage() {
  return <LegalPage md={privacyWithAdenda(PRIVACY_MD)} />;
}
