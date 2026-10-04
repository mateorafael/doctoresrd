import { Link } from "react-router-dom";
import { useI18n } from "../i18n/context";

/**
 * Shown instead of the review form when no patient is logged in: leaving a
 * review requires a patient account (doctor search and profiles stay public).
 */
export function ReviewLoginRequired() {
  const { t } = useI18n();
  return (
    <p className="review-login-required" data-testid="review-login-required">
      {t("reviewLoginRequired")}.{" "}
      <Link to="/login?tipo=paciente">{t("reviewLoginLink")}</Link>
    </p>
  );
}
