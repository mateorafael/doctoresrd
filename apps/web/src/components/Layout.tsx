import { useEffect, useState } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";
import { useI18n } from "../i18n/context";
import { ReportProblemButton } from "./ReportProblem";
import {
  DOCTOR_AUTH_EVENT,
  isDoctorLoggedIn,
} from "../auth/doctorSession";

export function Layout() {
  const { t, toggleLang, lang } = useI18n();
  const [loggedIn, setLoggedIn] = useState(() => isDoctorLoggedIn());

  useEffect(() => {
    const sync = () => setLoggedIn(isDoctorLoggedIn());
    window.addEventListener(DOCTOR_AUTH_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(DOCTOR_AUTH_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  return (
    <div className="app-shell">
      <video
        className="site-bg-video"
        autoPlay
        muted
        loop
        playsInline
        aria-hidden
      >
        <source src="/bg-hero.mp4" type="video/mp4" />
      </video>
      <div className="site-bg-scrim" aria-hidden />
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
              {loggedIn ? t("navProfile") : t("navDoctor")}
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
        <p>{t("footerCredit")}</p>
        <p className="site-footer__links">
          <ReportProblemButton />
        </p>
      </footer>
    </div>
  );
}
