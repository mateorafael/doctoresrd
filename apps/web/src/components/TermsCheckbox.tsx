/**
 * Terms acceptance checkbox.
 */
import { Link } from "react-router-dom";
import { useI18n } from "../i18n/context";
import { PATIENT_CONSENT_MD } from "../legal/texts";
import { consentWithAdenda } from "../legal/adenda";
import { LegalDoc } from "./LegalDoc";
import { LEGAL_VERSION } from "../utils/legal";

/**
 * Explicit, unchecked-by-default consent required on every account-creation
 * path. `required` makes the browser block the submit; the API enforces it too.
 * kind="patient" shows the Consentimiento del Paciente with its "[ ] Acepto" box;
 * kind="provider" (doctor, farmacia, laboratorio) adds the Términos para Proveedores.
 */
export function TermsCheckbox({
  checked,
  onChange,
  kind = "any",
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  kind?: "patient" | "provider" | "any";
}) {
  const { t } = useI18n();
  const base = (
    <>
      <Link to="/terminos" target="_blank" rel="noopener">
        {t("termsOfUse")}
      </Link>
      {", "}
      <Link to="/privacidad" target="_blank" rel="noopener">
        {t("termsPrivacyLink")}
      </Link>
    </>
  );
  if (kind === "patient") {
    return (
      <div className="card legal-consent" data-testid="terms-checkbox">
        <LegalDoc md={consentWithAdenda(PATIENT_CONSENT_MD)} skipTitle checkbox={{ checked, onChange }} />
        <p className="muted small">Al aceptar también aceptas los {base}.</p>
      </div>
    );
  }
  return (
    <label className="terms-checkbox" data-testid="terms-checkbox">
      <input type="checkbox" required checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {t("termsAcceptPrefix")} {base}
        {kind === "provider" ? (
          <>
            {" y los "}
            <Link to="/terminos-proveedores" target="_blank" rel="noopener">
              Términos y Acuerdo de Tratamiento para Proveedores
            </Link>
          </>
        ) : (
          <>
            {", y según tu cuenta, el "}
            <Link to="/consentimiento" target="_blank" rel="noopener">Consentimiento del Paciente</Link>
            {" o los "}
            <Link to="/terminos-proveedores" target="_blank" rel="noopener">Términos para Proveedores</Link>
          </>
        )}{" "}
        (versión {LEGAL_VERSION})
      </span>
    </label>
  );
}
