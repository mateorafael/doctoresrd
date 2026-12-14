/**
 * Build-time server entry for scripts/prerender.mjs: renders a public route
 * (see seo/routes.tsx) to HTML and returns the page's SEO metadata.
 */
import { renderToString } from "react-dom/server";
import { Route, Routes, StaticRouter } from "react-router-dom";
import { Layout } from "./components/Layout";
import { ReportProblemProvider } from "./components/ReportProblem";
import { I18nProvider } from "./i18n/context";
import { publicRoutes } from "./seo/routes";
import { institucionesEnabled } from "./instituciones/flag";
import { InstSearchPage } from "./instituciones/InstSearch";
import { SeoServerProvider, type SeoServerState } from "./seo/useSeo";

export { renderHeadHtml, injectHead, injectRoot, seoDataScript, NOINDEX_ROBOTS } from "./seo/meta";
export { SPECIALTIES_SEO } from "./seo/specialties";
export { CITIES_SEO, pointInCity, cityRadiusKm } from "./seo/cities";
export { specialtyIndexable } from "./seo/content";
export { CITY_GUIDES } from "./seo/cityGuides";
export { toSeoDoctor } from "./seo/pages";
export { SITE_URL } from "./seo/site";
export { LEGAL_VERSION } from "./utils/legal";
/** Instituciones (Clínicas y Hospitales) public search pages are prerendered only when the flag is on. */
export const INSTITUCIONES_ON = institucionesEnabled();

/** Server render for prerendering (HTML plus SEO state). */
export function render(url: string, data?: unknown): { html: string; state: SeoServerState } {
  const state: SeoServerState = { data };
  const html = renderToString(
    <SeoServerProvider state={state}>
      <I18nProvider>
        <StaticRouter location={url}>
          <ReportProblemProvider>
            <Routes>
              <Route element={<Layout />}>
                {publicRoutes()}
                {institucionesEnabled() ? <Route path="clinicas" element={<InstSearchPage />} /> : null}
                {institucionesEnabled() ? <Route path="clinicas/:ciudad" element={<InstSearchPage kind="clinica" />} /> : null}
                {institucionesEnabled() ? <Route path="hospitales/:ciudad" element={<InstSearchPage kind="hospital" />} /> : null}
              </Route>
            </Routes>
          </ReportProblemProvider>
        </StaticRouter>
      </I18nProvider>
    </SeoServerProvider>
  );
  return { html, state };
}
export { sitemapXml, sitemapIndexXml } from "./seo/sitemap";
