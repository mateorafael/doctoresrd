import { LegalPage } from "../components/LegalDoc";
import { PRIVACY_MD } from "../legal/texts";
import { privacyWithAdenda } from "../legal/adenda";


export function PrivacyPage() {
  return <LegalPage md={privacyWithAdenda(PRIVACY_MD)} />;
}
