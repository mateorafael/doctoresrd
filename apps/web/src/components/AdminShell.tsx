import { Outlet } from "react-router-dom";
import { useI18n } from "../i18n/context";
import { Logo } from "./Logo";

/** Minimal chrome for /admin — no doctor Profile/Search nav. */
export function AdminShell() {
  const { t, toggleLang, lang } = useI18n();

  return (
    <div className="app-shell admin-shell">
      <header className="site-header admin-header">
        <div className="header-inner">
          <Logo suffix={`· ${t("adminDoctors")}`} />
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
