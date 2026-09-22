import { Outlet } from "react-router-dom";
import { useI18n } from "../i18n/context";

/** Minimal chrome for /admin — no doctor Profile/Search nav. */
export function AdminShell() {
  const { t, toggleLang, lang } = useI18n();

  return (
    <div className="app-shell admin-shell">
      <header className="site-header admin-header">
        <div className="header-inner">
          <span className="logo" aria-label={t("adminDoctors")}>
            <span className="logo-mark" aria-hidden>
              +
            </span>
            {t("appName")} · {t("adminDoctors")}
          </span>
          <nav className="nav" aria-label="Admin">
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
    </div>
  );
}
