import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { FacilityProfilePage } from "./pages/FacilityProfilePage";
import { LoginPage } from "./pages/LoginPage";
import { PatientProfilePage } from "./pages/PatientProfilePage";
import { PatientSearchPage } from "./pages/PatientSearchPage";
import { AdminShell } from "./components/AdminShell";
import { RouteErrorBoundary } from "./components/ErrorBoundary";
import { Layout } from "./components/Layout";
import { ReportProblemProvider } from "./components/ReportProblem";
import { I18nProvider } from "./i18n/context";
import { BookingPage } from "./pages/BookingPage";
import { AdminPage } from "./pages/AdminPage";
import { DoctorAreaPage } from "./pages/DoctorAreaPage";
import { DoctorProfilePage } from "./pages/DoctorProfilePage";
import { HomePage } from "./pages/HomePage";
import { PrivacyPage } from "./pages/PrivacyPage";

export default function App() {
  return (
    <I18nProvider>
      <BrowserRouter>
        <ReportProblemProvider>
        <RouteErrorBoundary>
        <Routes>
          {/* Admin is a separate app shell — not inside doctor Layout nav. */}
          <Route path="admin" element={<AdminShell />}>
            <Route index element={<AdminPage />} />
          </Route>
          <Route element={<Layout />}>
            <Route index element={<HomePage />} />
            <Route path="login" element={<LoginPage />} />
            <Route path="paciente" element={<PatientProfilePage />} />
            <Route path="farmacia" element={<FacilityProfilePage kind="pharmacy" />} />
            <Route path="laboratorio" element={<FacilityProfilePage kind="laboratory" />} />
            <Route path="buscar-paciente" element={<PatientSearchPage />} />
            <Route path="doctors/:id" element={<DoctorProfilePage />} />
            <Route path="doctors/:id/book" element={<BookingPage />} />
            <Route path="doctor" element={<DoctorAreaPage />} />
            <Route path="privacidad" element={<PrivacyPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
        </RouteErrorBoundary>
        </ReportProblemProvider>
      </BrowserRouter>
    </I18nProvider>
  );
}
