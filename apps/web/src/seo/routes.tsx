/**
 * Public routes that are prerendered to static HTML (scripts/prerender.mjs).
 * Rendered inside <Layout> both by the browser app (App.tsx) and by the
 * server entry (entry-server.tsx). Call as a function: <Routes> needs <Route> children.
 */
import { Route } from "react-router-dom";
import { HomePage } from "../pages/HomePage";
import { PrivacyPage } from "../pages/PrivacyPage";
import { PatientConsentPage, ProviderTermsPage, TermsPage } from "../pages/TermsPage";
import { PricingPage } from "../pages/PricingPage";
import { ContactPage } from "../pages/ContactPage";
import { DeliveryPolicyPage, PaymentSecurityPage, PricingClausesPage, RefundPolicyPage } from "../pages/PaymentPolicyPages";
import { homeMeta, privacyMeta, termsMeta } from "./content";
import { CityHubPage, SpecialtiesIndexPage, SpecialtyPage } from "./pages";
import { useSeo } from "./useSeo";

/**
 * Home is just the search card (no visible SEO block below it, by the owner's
 * decision). Only invisible-by-nature SEO stays: meta tags + Organization/WebSite
 * JSON-LD. Landing pages are reached via the sitemap and the footer link.
 */
function HomeRoute() {
  useSeo(homeMeta());
  return <HomePage />;
}

/** Privacy route. */
function PrivacyRoute() {
  useSeo(privacyMeta());
  return <PrivacyPage />;
}

/** Terms route. */
function TermsRoute() {
  useSeo(termsMeta());
  return <TermsPage />;
}

/** Routes that are prerendered. */
export function publicRoutes() {
  return [
    <Route key="home" index element={<HomeRoute />} />,
    <Route key="specs" path="especialidades" element={<SpecialtiesIndexPage />} />,
    <Route key="spec" path="especialidades/:slug" element={<SpecialtyPage />} />,
    <Route key="spec-city" path="especialidades/:slug/:city" element={<SpecialtyPage />} />,
    <Route key="city-hub" path="medicos/:city" element={<CityHubPage />} />,
    <Route key="privacy" path="privacidad" element={<PrivacyRoute />} />,
    <Route key="terms" path="terminos" element={<TermsRoute />} />,
    <Route key="terms-prov" path="terminos-proveedores" element={<ProviderTermsPage />} />,
    <Route key="consent" path="consentimiento" element={<PatientConsentPage />} />,
    <Route key="pricing" path="precios" element={<PricingPage />} />,
    <Route key="contact" path="contacto" element={<ContactPage />} />,
    <Route key="refunds" path="reembolsos" element={<RefundPolicyPage />} />,
    <Route key="pay-sec" path="seguridad-pagos" element={<PaymentSecurityPage />} />,
    <Route key="delivery" path="entrega" element={<DeliveryPolicyPage />} />,
    <Route key="pay-terms" path="terminos-pagos" element={<PricingClausesPage />} />,
  ];
}
