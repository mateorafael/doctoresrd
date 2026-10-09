/**
 * Public routes that are prerendered to static HTML (scripts/prerender.mjs).
 * Rendered inside <Layout> both by the browser app (App.tsx) and by the
 * server entry (entry-server.tsx). Call as a function: <Routes> needs <Route> children.
 */
import { Route } from "react-router-dom";
import { HomePage } from "../pages/HomePage";
import { PrivacyPage } from "../pages/PrivacyPage";
import { TermsPage } from "../pages/TermsPage";
import { privacyMeta, termsMeta } from "./content";
import { HomeSeoContent, SpecialtiesIndexPage, SpecialtyPage } from "./pages";
import { useSeo } from "./useSeo";

function HomeRoute() {
  return (
    <>
      <HomePage />
      <HomeSeoContent />
    </>
  );
}

function PrivacyRoute() {
  useSeo(privacyMeta());
  return <PrivacyPage />;
}

function TermsRoute() {
  useSeo(termsMeta());
  return <TermsPage />;
}

export function publicRoutes() {
  return [
    <Route key="home" index element={<HomeRoute />} />,
    <Route key="specs" path="especialidades" element={<SpecialtiesIndexPage />} />,
    <Route key="spec" path="especialidades/:slug" element={<SpecialtyPage />} />,
    <Route key="spec-city" path="especialidades/:slug/:city" element={<SpecialtyPage />} />,
    <Route key="privacy" path="privacidad" element={<PrivacyRoute />} />,
    <Route key="terms" path="terminos" element={<TermsRoute />} />,
  ];
}
