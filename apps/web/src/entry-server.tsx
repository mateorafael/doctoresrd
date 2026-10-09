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
import { SeoServerProvider, type SeoServerState } from "./seo/useSeo";

export { renderHeadHtml, injectHead, injectRoot, seoDataScript, NOINDEX_ROBOTS } from "./seo/meta";
export { SPECIALTIES_SEO } from "./seo/specialties";
export { CITIES_SEO, pointInCity, cityRadiusMiles } from "./seo/cities";
export { specialtyIndexable } from "./seo/content";
export { toSeoDoctor } from "./seo/pages";
export { SITE_URL } from "./seo/site";
export { LEGAL_VERSION } from "./utils/legal";

export function render(url: string, data?: unknown): { html: string; state: SeoServerState } {
  const state: SeoServerState = { data };
  const html = renderToString(
    <SeoServerProvider state={state}>
      <I18nProvider>
        <StaticRouter location={url}>
          <ReportProblemProvider>
            <Routes>
              <Route element={<Layout />}>{publicRoutes()}</Route>
            </Routes>
          </ReportProblemProvider>
        </StaticRouter>
      </I18nProvider>
    </SeoServerProvider>
  );
  return { html, state };
}
export { sitemapXml, sitemapIndexXml } from "./seo/sitemap";
