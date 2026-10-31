import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useI18n } from "../i18n/context";
import { Logo } from "./Logo";
import { ReportProblemButton } from "./ReportProblem";
import { TermsGate } from "./TermsGate";
import { auxiliaresEnabled } from "../auxiliares/flag";
import { NotificationBell } from "../auxiliares/NotificationBell";
import {
  DOCTOR_AUTH_EVENT,
  isDoctorLoggedIn,
} from "../auth/doctorSession";
import { clearAccountSession, getAccountRole, getSessionRole, navItemsFor, subscribeSession } from "../auth/accountSession";

export function Layout() {
  const { t, toggleLang } = useI18n();
  // EMR phase 1: menus depend on who is logged in (doctor / patient / pharmacy / lab).
  const [role, setRole] = useState(() => getSessionRole());
  // Phones: the nav collapses behind a menu button (see .nav-toggle in index.css).
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (target && !target.closest(".site-header")) setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer);
    };
  }, [menuOpen]);

  useEffect(() => {
    // A doctor login (/doctor) ends any patient / pharmacy / lab session: one identity at a time.
    const onDoctor = () => {
      if (isDoctorLoggedIn() && getAccountRole()) clearAccountSession();
    };
    window.addEventListener(DOCTOR_AUTH_EVENT, onDoctor);
    const unsubscribe = subscribeSession(() => setRole(getSessionRole()));
    return () => {
      window.removeEventListener(DOCTOR_AUTH_EVENT, onDoctor);
      unsubscribe();
    };
  }, []);

  return (
    <div className="app-shell">
      <header className="site-header">
        <div className="header-inner">
          <Logo to="/" />
          <div className="header-actions">
            <nav
              id="site-nav"
              className={`nav site-nav${menuOpen ? " is-open" : ""}`}
              aria-label={t("navMainLabel")}
            >
              {navItemsFor(role).map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) => (isActive ? "active" : "")}
                >
                  {t(item.labelKey)}
                </NavLink>
              ))}
            </nav>
            {auxiliaresEnabled() ? <NotificationBell sessionKey={role} /> : null}
            <button
              type="button"
              className="lang-toggle"
              onClick={toggleLang}
              aria-label={t("langToggleLabel")}
            >
              {t("langToggle")}
            </button>
            <button
              type="button"
              className={`nav-toggle${menuOpen ? " is-open" : ""}`}
              aria-expanded={menuOpen}
              aria-controls="site-nav"
              aria-label={menuOpen ? t("menuClose") : t("menuOpen")}
              onClick={() => setMenuOpen((v) => !v)}
            >
              <span className="nav-toggle__bars" aria-hidden />
            </button>
          </div>
        </div>
      </header>
      <main className="site-main">
        <Outlet />
      </main>
      <footer className="site-footer">
        <p className="site-footer__links">
          <ReportProblemButton />
          <span aria-hidden> · </span>
          <Link to="/privacidad" className="site-footer__privacy">
            {t("privacyPolicy")}
          </Link>
          <span aria-hidden> · </span>
          <Link to="/terminos" className="site-footer__terms">
            {t("termsOfUse")}
          </Link>
          <span aria-hidden> · </span>
          <Link to="/terminos-proveedores">Términos para proveedores</Link>
          <span aria-hidden> · </span>
          <Link to="/consentimiento">Consentimiento del paciente</Link>
          <span aria-hidden> · </span>
          <Link to="/especialidades" className="site-footer__specialties">
            {t("footerSpecialties")}
          </Link>
        </p>
        <p className="site-footer__credit">Hecho con ❤️ por Rafael Mateo</p>
      </footer>
      <TermsGate sessionKey={role} />
    </div>
  );
}
