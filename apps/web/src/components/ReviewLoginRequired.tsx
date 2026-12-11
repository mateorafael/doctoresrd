/**
 * Asks the patient to log in before reviewing.
 */
import { Link, useLocation } from "react-router-dom";
import { useI18n } from "../i18n/context";

/**
 * Shown instead of the review form when no patient is logged in: leaving a
 * review requires a patient account (doctor search and profiles stay public).
 */
export function ReviewLoginRequired() {
  const { t } = useI18n();
  const loc = useLocation();
  const back = encodeURIComponent(`${loc.pathname}${loc.search}#profile-section-reviews`);
  return (
    <p className="review-login-required" data-testid="review-login-required">
      {t("reviewLoginRequired")}.{" "}
      <Link to={`/login?tipo=paciente&volver=${back}`}>{t("reviewLoginLink")}</Link>
    </p>
  );
}
