import { Link, NavLink, Outlet } from "react-router-dom";
import { useI18n } from "../i18n/context";
import { api } from "../api/client";

export function Layout() {
  const { t, toggleLang, lang } = useI18n();

  return (
    <div className="app-shell">
      <header className="site-header">
        <div className="header-inner">
          <Link to="/" className="logo" aria-label={t("appName")}>
            <span className="logo-mark" aria-hidden>
              +
            </span>
            {t("appName")}
          </Link>
          <nav className="nav" aria-label="Main">
            <NavLink to="/" end className={({ isActive }) => (isActive ? "active" : "")}>
              {t("navSearch")}
            </NavLink>
            <NavLink
              to="/doctor"
              className={({ isActive }) => (isActive ? "active" : "")}
            >
              {t("navDoctor")}
            </NavLink>
            <button
              type="button"
              className="lang-toggle"
              onClick={toggleLang}
              aria-label={lang === "es" ? "Switch to English" : "Cambiar a español"}
            >
              {t("langToggle")}
            </button>
          </nav>
        </div>
      </header>
      <main className="site-main">
        <Outlet />
      </main>
      <footer className="site-footer">
        <p>
          {t("appName")} · API{" "}
          <code>{api.baseUrl}</code>
        </p>
      </footer>
    </div>
  );
}
