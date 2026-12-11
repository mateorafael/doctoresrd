/**
 * App shell: routes (lazy-loaded pages), header, footer.
 */
import { lazy, Suspense } from "react";
import { AgendaRedirect } from "./components/AgendaRedirect";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { RouteErrorBoundary } from "./components/ErrorBoundary";
import { Layout } from "./components/Layout";
import { ReportProblemProvider } from "./components/ReportProblem";
import { I18nProvider } from "./i18n/context";
import { DoctorProfilePage } from "./pages/DoctorProfilePage";
import { publicRoutes } from "./seo/routes";
import { auxiliaresEnabled } from "./auxiliares/flag";
import { billingEnabled } from "./facturacion/flag";
import { institucionesEnabled } from "./instituciones/flag";

// Private / logged-in areas are split into their own chunks so the public pages
// (home, specialties, doctor profiles) download and render faster.
const AdminShell = lazy(() => import("./components/AdminShell").then((m) => ({ default: m.AdminShell })));
const AdminPage = lazy(() => import("./pages/AdminPage").then((m) => ({ default: m.AdminPage })));
const LoginPage = lazy(() => import("./pages/LoginPage").then((m) => ({ default: m.LoginPage })));
const PatientProfilePage = lazy(() =>
  import("./pages/PatientProfilePage").then((m) => ({ default: m.PatientProfilePage }))
);
const FacilityProfilePage = lazy(() =>
  import("./pages/FacilityProfilePage").then((m) => ({ default: m.FacilityProfilePage }))
);
const PatientBookingsPage = lazy(() =>
  import("./pages/PatientBookingsPage").then((m) => ({ default: m.PatientBookingsPage }))
);
const PatientAccessLogPage = lazy(() =>
  import("./pages/PatientAccessLogPage").then((m) => ({ default: m.PatientAccessLogPage }))
);
const PatientSearchPage = lazy(() =>
  import("./pages/PatientSearchPage").then((m) => ({ default: m.PatientSearchPage }))
);
const BookingPage = lazy(() => import("./pages/BookingPage").then((m) => ({ default: m.BookingPage })));
const BitacoraPage = lazy(() => import("./auxiliares/BitacoraPage").then((m) => ({ default: m.BitacoraPage })));
const EquipoPage = lazy(() => import("./auxiliares/EquipoPage").then((m) => ({ default: m.EquipoPage })));
const FirmasPage = lazy(() => import("./auxiliares/FirmasPage").then((m) => ({ default: m.FirmasPage })));
const AdminFirmantes = lazy(() => import("./auxiliares/FirmasPage").then((m) => ({ default: m.AdminFirmantesView })));
const PermisosPage = lazy(() => import("./auxiliares/PermisosPage").then((m) => ({ default: m.PermisosPage })));
const FacturacionPage = lazy(() => import("./facturacion/FacturacionPage").then((m) => ({ default: m.FacturacionPage })));
const StaffPortal = lazy(() => import("./auxiliares/portal/StaffPortal").then((m) => ({ default: m.StaffPortal })));
const InstRegisterPage = lazy(() => import("./instituciones/InstRegisterPage").then((m) => ({ default: m.InstRegisterPage })));
const InstActivatePage = lazy(() => import("./instituciones/InstActivatePage").then((m) => ({ default: m.InstActivatePage })));
const InstLoginPage = lazy(() => import("./instituciones/InstLoginPage").then((m) => ({ default: m.InstLoginPage })));
const InstPublicPage = lazy(() => import("./instituciones/InstPublicPage").then((m) => ({ default: m.InstPublicPage })));
const ClinicasRedirect = lazy(() => import("./instituciones/InstSearch").then((m) => ({ default: m.ClinicasRedirect })));
const InstSearchPage = lazy(() => import("./instituciones/InstSearch").then((m) => ({ default: m.InstSearchPage })));
const AdminAzul = lazy(() => import("./facturacion/AdminAzul").then((m) => ({ default: m.AdminAzul })));
const AdminInstituciones = lazy(() => import("./instituciones/AdminInstituciones").then((m) => ({ default: m.AdminInstituciones })));
const InstitutionTermsPage = lazy(() => import("./pages/TermsPage").then((m) => ({ default: m.InstitutionTermsPage })));
const DoctorAreaPage = lazy(() => import("./pages/DoctorAreaPage").then((m) => ({ default: m.DoctorAreaPage })));

/** Fallback while a page loads. */
function Loading() {
  return <div className="page" aria-busy="true" />;
}

/** Lazy page inside the Layout: only the main area waits, the header stays. */
function s(el: JSX.Element) {
  return <Suspense fallback={<Loading />}>{el}</Suspense>;
}

/** Root component. */
export default function App() {
  return (
    <I18nProvider>
      <BrowserRouter>
        <ReportProblemProvider>
        <RouteErrorBoundary>
        <Suspense fallback={<Loading />}>
        <Routes>
          {/* Admin is a separate app shell — not inside doctor Layout nav. */}
          <Route path="admin" element={<AdminShell />}>
            <Route index element={<AdminPage />} />
            <Route path="pagos" element={<AdminAzul />} />
            {auxiliaresEnabled() ? <Route path="firmantes" element={<AdminFirmantes />} /> : null}
            {institucionesEnabled() ? <Route path="instituciones" element={<AdminInstituciones />} /> : null}
          </Route>
          {/* Auxiliares staff portal: own shell, own login (flag off → not routed at all). */}
          {auxiliaresEnabled() ? <Route path="auxiliares/*" element={<StaffPortal />} /> : null}
          <Route element={<Layout />}>
            {publicRoutes()}
            <Route path="login" element={s(<LoginPage />)} />
            {institucionesEnabled() ? <Route path="terminos-instituciones" element={s(<InstitutionTermsPage />)} /> : null}
            {institucionesEnabled() ? <Route path="instituciones/registro" element={s(<InstRegisterPage />)} /> : null}
            {institucionesEnabled() ? <Route path="instituciones/ingresar" element={s(<InstLoginPage />)} /> : null}
            {institucionesEnabled() ? <Route path="instituciones/activar" element={s(<InstActivatePage />)} /> : null}
            {institucionesEnabled() ? <Route path="instituciones/:id" element={s(<InstPublicPage />)} /> : null}
            {institucionesEnabled() ? <Route path="clinicas" element={s(<ClinicasRedirect />)} /> : null}
            {institucionesEnabled() ? <Route path="clinicas/:ciudad" element={s(<InstSearchPage kind="clinica" />)} /> : null}
            {institucionesEnabled() ? <Route path="hospitales/:ciudad" element={s(<InstSearchPage kind="hospital" />)} /> : null}
            <Route path="paciente" element={s(<PatientProfilePage />)} />
            <Route path="paciente/citas" element={s(<PatientBookingsPage />)} />
            <Route path="paciente/accesos" element={s(<PatientAccessLogPage />)} />
            <Route path="farmacia" element={s(<FacilityProfilePage kind="pharmacy" />)} />
            <Route path="laboratorio" element={s(<FacilityProfilePage kind="laboratory" />)} />
            {auxiliaresEnabled() ? <Route path="bitacora" element={s(<BitacoraPage />)} /> : null}
            {auxiliaresEnabled() ? <Route path="equipo" element={s(<EquipoPage />)} /> : null}
            {auxiliaresEnabled() ? <Route path="permisos" element={s(<PermisosPage />)} /> : null}
            {billingEnabled() ? <Route path="facturacion" element={s(<FacturacionPage />)} /> : null}
            {auxiliaresEnabled() ? <Route path="firmas" element={s(<FirmasPage />)} /> : null}
            <Route path="buscar-paciente" element={s(<PatientSearchPage />)} />
            {/* Canonical public profile: /doctores/:id/:slug (old /doctors/:id is redirected). */}
            <Route path="doctores/:id/:slug?" element={<DoctorProfilePage />} />
            <Route path="doctors/:id" element={<DoctorProfilePage />} />
            <Route path="doctors/:id/book" element={s(<BookingPage />)} />
            <Route path="doctor" element={s(<DoctorAreaPage />)} />
            <Route path="doctor/agenda" element={<AgendaRedirect />} />
            <Route path="doctor/agenda/:bookingId" element={<AgendaRedirect />} />
            <Route path="doctor/calendario" element={<AgendaRedirect />} />
            <Route path="doctor/calendario/:bookingId" element={<AgendaRedirect />} />
            <Route path="doctor/calendar" element={<AgendaRedirect />} />
            <Route path="doctor/citas" element={<AgendaRedirect />} />
            <Route path="agenda" element={<AgendaRedirect />} />
            <Route path="calendario" element={<AgendaRedirect />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
        </Suspense>
        </RouteErrorBoundary>
        </ReportProblemProvider>
      </BrowserRouter>
    </I18nProvider>
  );
}
