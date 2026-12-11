/**
 * Admin layout with side navigation.
 */
import { Link, Outlet } from "react-router-dom";
import { institucionesEnabled } from "../instituciones/flag";
import { useI18n } from "../i18n/context";
import { Logo } from "./Logo";

/** Minimal chrome for /admin — no doctor Profile/Search nav. */
export function AdminShell() {
  const { t, toggleLang } = useI18n();

  return (
    <div className="app-shell admin-shell">
      <header className="site-header admin-header">
        <div className="header-inner">
          <Logo suffix={`· ${t("adminDoctors")}`} />
          <nav className="nav" aria-label={t("adminDoctors")}>
            {institucionesEnabled() ? (
              <>
                <Link to="/admin">{t("adminDoctors")}</Link>
                <Link to="/admin/instituciones">Instituciones</Link>
              </>
            ) : null}
            <Link to="/admin/pagos">Pagos</Link>
            <button
              type="button"
              className="lang-toggle"
              onClick={toggleLang}
              aria-label={t("langToggleLabel")}
            >
              {t("langToggle")}
            </button>
          </nav>
        </div>
      </header>
      <main className="site-main">
        <Outlet />
      </main>
    </div>
  );
}
