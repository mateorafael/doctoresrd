/**
 * Ley 172-13 consent note on forms.
 */
import { Link } from "react-router-dom";
import { useI18n } from "../i18n/context";

/** "Al continuar aceptas la Política de Privacidad" under signup / booking forms. */
export function PrivacyConsentNote() {
  const { t } = useI18n();
  return (
    <p className="muted small privacy-consent-note">
      {t("privacyConsentPrefix")}{" "}
      <Link to="/privacidad" target="_blank" rel="noopener">
        {t("privacyPolicy")}
      </Link>
      .
    </p>
  );
}
