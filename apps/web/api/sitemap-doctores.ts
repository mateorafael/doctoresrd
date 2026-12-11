/** /sitemap-doctores.xml — live list of public doctor profiles (Vercel function). */
import { type SeoDoctor } from "../src/seo/content.js";
import { doctorPath } from "../src/seo/site.js";
import { sitemapXml } from "../src/seo/sitemap.js";
import { API_URL, fetchJson, type Req, type Res } from "./_lib.js";

/** Sitemap of doctor profiles. */
export default async function handler(_req: Req, res: Res) {
  let doctors: SeoDoctor[] = [];
  try {
    const r = await fetchJson<SeoDoctor[]>(`${API_URL}/doctors`, 8000);
    if (r.status >= 500) throw new Error(`API ${r.status}`);
    doctors = Array.isArray(r.data) ? r.data : [];
  } catch {
    res.statusCode = 503;
    res.setHeader("Retry-After", "300");
    res.setHeader("Cache-Control", "no-store");
    return res.end("Sitemap temporalmente no disponible");
  }
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400");
  res.setHeader("X-Robots-Tag", "noindex");
  res.end(
    sitemapXml(
      doctors.map((d) => {
        // Only a real modification time is sent (Google ignores made-up lastmod values).
        const updated = (d as { updatedAt?: string }).updatedAt;
        const lastmod = updated && !Number.isNaN(Date.parse(updated)) ? updated.slice(0, 10) : undefined;
        return { path: doctorPath(d), changefreq: "weekly", priority: 0.7, lastmod };
      })
    )
  );
}
