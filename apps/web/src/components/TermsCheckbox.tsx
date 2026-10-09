import { Link } from "react-router-dom";
import { useI18n } from "../i18n/context";

/**
 * Explicit, unchecked-by-default consent required on every account-creation
 * path. `required` makes the browser block the submit; the API enforces it too.
 */
export function TermsCheckbox({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  const { t } = useI18n();
  return (
    <label className="terms-checkbox" data-testid="terms-checkbox">
      <input type="checkbox" required checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {t("termsAcceptPrefix")}{" "}
        <Link to="/terminos" target="_blank" rel="noopener">
          {t("termsOfUse")}
        </Link>{" "}
        {t("termsAcceptAnd")}{" "}
        <Link to="/privacidad" target="_blank" rel="noopener">
          {t("termsPrivacyLink")}
        </Link>
      </span>
    </label>
  );
}
