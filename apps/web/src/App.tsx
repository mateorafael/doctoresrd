import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { I18nProvider } from "./i18n/context";
import { BookingPage } from "./pages/BookingPage";
import { AdminPage } from "./pages/AdminPage";
import { DoctorAreaPage } from "./pages/DoctorAreaPage";
import { DoctorProfilePage } from "./pages/DoctorProfilePage";
import { HomePage } from "./pages/HomePage";

export default function App() {
  return (
    <I18nProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<HomePage />} />
            <Route path="doctors/:id" element={<DoctorProfilePage />} />
            <Route path="doctors/:id/book" element={<BookingPage />} />
            <Route path="doctor" element={<DoctorAreaPage />} />
            <Route path="admin" element={<AdminPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </I18nProvider>
  );
}
