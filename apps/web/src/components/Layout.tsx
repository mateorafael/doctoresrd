import { useEffect, useState } from "react";
import { PaymentBrands } from "./PaymentBrands";
import { PAYMENT_POLICY_LINKS } from "../legal/pagos";
import { BUSINESS } from "../utils/business";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useI18n } from "../i18n/context";
import { Logo } from "./Logo";
import { ReportProblemButton } from "./ReportProblem";
import { TermsGate } from "./TermsGate";
import { auxiliaresEnabled } from "../auxiliares/flag";
import { institucionesEnabled } from "../instituciones/flag";
import { NotificationBell } from "../auxiliares/NotificationBell";
import {
  DOCTOR_AUTH_EVENT,
  isDoctorLoggedIn,
} from "../auth/doctorSession";
import { clearAccountSession, getAccountRole, getSessionRole, navItemsFor, subscribeSession } from "../auth/accountSession";

export function Layout() {
  const { t, toggleLang } = useI18n();
  const [footOpen, setFootOpen] = useState<string | null>(null);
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
        <div className="site-footer__cols">
          <nav className="site-footer__col" aria-label="Plataforma" data-open={footOpen === "plataforma" ? "" : undefined}>
            <h2 className="site-footer__h"><button type="button" className="site-footer__toggle" aria-expanded={footOpen === "plataforma"} onClick={() => setFootOpen(footOpen === "plataforma" ? null : "plataforma")}>Plataforma</button></h2>
            <ul>
              <li><Link to="/">Buscar médico</Link></li>
              <li><Link to="/especialidades" className="site-footer__specialties">{t("footerSpecialties")}</Link></li>
              {institucionesEnabled() ? <li><Link to="/clinicas">Clínicas</Link></li> : null}
              <li><Link to="/precios">Precios</Link></li>
              <li><ReportProblemButton /></li>
            </ul>
          </nav>
          <nav className="site-footer__col site-footer__links" aria-label="Legal" data-open={footOpen === "legal" ? "" : undefined}>
            <h2 className="site-footer__h"><button type="button" className="site-footer__toggle" aria-expanded={footOpen === "legal"} onClick={() => setFootOpen(footOpen === "legal" ? null : "legal")}>Legal</button></h2>
            <ul>
              <li><Link to="/terminos" className="site-footer__terms">{t("termsOfUse")}</Link></li>
              <li><Link to="/terminos-proveedores">Términos para proveedores</Link></li>
              <li><Link to="/privacidad" className="site-footer__privacy">{t("privacyPolicy")}</Link></li>
              <li><Link to="/consentimiento">Consentimiento del paciente</Link></li>
            </ul>
          </nav>
          <nav className="site-footer__col site-footer__payments" aria-label="Pagos" data-open={footOpen === "pagos" ? "" : undefined}>
            <h2 className="site-footer__h"><button type="button" className="site-footer__toggle" aria-expanded={footOpen === "pagos"} onClick={() => setFootOpen(footOpen === "pagos" ? null : "pagos")}>Pagos</button></h2>
            <ul>
              {PAYMENT_POLICY_LINKS.map((l) => (
                <li key={l.path}><Link to={l.path}>{l.label}</Link></li>
              ))}
            </ul>
          </nav>
          <div className="site-footer__col site-footer__business" data-testid="footer-business">
            <h2 className="site-footer__h">Contacto</h2>
            <ul>
              <li>{BUSINESS.name}{BUSINESS.rnc ? <> · RNC {BUSINESS.rnc}</> : null}</li>
              <li className="site-footer__addr">{BUSINESS.address}</li>
              <li>Tel. <a href={`tel:+1${BUSINESS.phone.replace(/\D/g, "")}`}>{BUSINESS.phone}</a></li>
              <li><a href={`mailto:${BUSINESS.email}`}>{BUSINESS.email}</a></li>
              <li><Link to="/contacto">Contacto</Link></li>
            </ul>
          </div>
        </div>
        <div className="site-footer__bottom">
          <span className="site-footer__brands"><PaymentBrands /></span>
          <span className="site-footer__copy">© {new Date().getFullYear()} DoctoresRD.com</span>
          <span className="site-footer__credit">Hecho con ❤️ por Rafael Mateo</span>
        </div>
      </footer>
      <TermsGate sessionKey={role} />
    </div>
  );
}
