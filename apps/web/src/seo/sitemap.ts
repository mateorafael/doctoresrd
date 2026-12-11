/** sitemap.xml helpers (pure; used by the prerender and the doctors sitemap function). */
import { escapeHtml } from "./meta.js";
import { absoluteUrl } from "./site.js";

type SitemapUrl = { path: string; changefreq?: string; priority?: number; lastmod?: string };

/** Sitemap XML. */
export function sitemapXml(urls: SitemapUrl[]): string {
  const body = urls
    .map((u) => {
      const parts = [`<loc>${escapeHtml(absoluteUrl(u.path))}</loc>`];
      if (u.lastmod) parts.push(`<lastmod>${escapeHtml(u.lastmod)}</lastmod>`);
      if (u.changefreq) parts.push(`<changefreq>${u.changefreq}</changefreq>`);
      if (u.priority != null) parts.push(`<priority>${u.priority.toFixed(1)}</priority>`);
      return `  <url>${parts.join("")}</url>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

/** Sitemap index XML. */
export function sitemapIndexXml(paths: string[], lastmod?: string): string {
  const body = paths
    .map(
      (p) =>
        `  <sitemap><loc>${escapeHtml(absoluteUrl(p))}</loc>${lastmod ? `<lastmod>${escapeHtml(lastmod)}</lastmod>` : ""}</sitemap>`
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</sitemapindex>\n`;
}
