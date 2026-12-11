/**
 * Shown when a profile is hidden or missing.
 */
import { Link } from "react-router-dom";
import type { DictKey } from "../i18n/dict";

/** API 404 codes that mean "no public profile here" (item 20: inactive = no plan). */
export function isProfileUnavailableCode(code: string | null | undefined): boolean {
  return code === "PROFILE_INACTIVE" || code === "DOCTOR_NOT_FOUND";
}

/** Friendly "Perfil no disponible" page for inactive (unpaid) or missing profiles. */
export function ProfileUnavailable({ t }: { t: (k: DictKey) => string }) {
  return (
    <div className="page">
      <section className="card profile-unavailable" data-testid="profile-unavailable">
        <h1>{t("profileUnavailableTitle")}</h1>
        <p className="muted">{t("profileUnavailableBody")}</p>
        <Link to="/" className="btn btn-primary">
          {t("navSearch")}
        </Link>
      </section>
    </div>
  );
}
