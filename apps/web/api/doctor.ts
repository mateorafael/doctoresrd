/**
 * Public doctor profile with server-rendered SEO (Vercel function).
 *   /doctores/:id/:slug  → 200 HTML (title, meta, canonical, Physician JSON-LD, content)
 *   /doctores/:id        → 301 to the canonical slug URL
 *   /doctors/:id (legacy)→ 301 to /doctores/:id/:slug
 * Not public (404 from the API) → SPA shell with noindex and status 404, so the doctor
 * can still preview an inactive profile while logged in.
 */
import { doctorMeta, type SeoDoctorProfile } from "../src/seo/content.js";
import { renderDoctorHtml } from "../src/seo/doctorHtml.js";
import { injectHead, injectRoot, NOINDEX_ROBOTS } from "../src/seo/meta.js";
import { doctorPath } from "../src/seo/site.js";
import { API_URL, bareDocument, fetchJson, loadShell, query, type Req, type Res } from "./_lib.js";

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Sends HTML with cache and robots headers. */
function send(res: Res, status: number, html: string, cache: string, robots?: string) {
  res.statusCode = status;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", cache);
  if (robots) res.setHeader("X-Robots-Tag", robots);
  res.end(html);
}

/** Server-rendered doctor profile page (SEO meta and structured data). */
export default async function handler(req: Req, res: Res) {
  const q = query(req);
  const id = q.get("id") ?? "";
  const slug = q.get("slug") ?? "";
  const legacy = q.get("legacy") === "1";
  const shell = (await loadShell(req)) ?? bareDocument();

  const notFound = (status: number, cache: string) =>
    send(
      res,
      status,
      injectHead(shell, {
        title: status === 404 ? "Perfil no disponible | DoctoresRD" : "DoctoresRD",
        description: "Este perfil médico no está disponible en DoctoresRD.",
        canonical: legacy ? `/doctors/${encodeURIComponent(id)}` : `/doctores/${encodeURIComponent(id)}`,
        robots: "noindex,follow",
      }),
      cache,
      NOINDEX_ROBOTS
    );

  if (!ID_RE.test(id)) return notFound(404, "public, max-age=0, s-maxage=300");

  let result: { status: number; data?: SeoDoctorProfile };
  try {
    result = await fetchJson<SeoDoctorProfile>(`${API_URL}/doctors/${encodeURIComponent(id)}`);
  } catch {
    result = { status: 503 };
  }
  if (result.status === 404 || result.status === 400 || result.status === 410) {
    return notFound(404, "public, max-age=0, s-maxage=60");
  }
  const d = result.data;
  if (!d || result.status >= 500 || (d as { inactive?: boolean }).inactive) {
    res.setHeader("Retry-After", "120");
    return notFound(503, "no-store");
  }

  const canonical = doctorPath(d);
  const expectedSlug = canonical.split("/").pop();
  if (legacy || slug !== expectedSlug || d.id !== id) {
    const extra = new URLSearchParams(q);
    extra.delete("id");
    extra.delete("slug");
    extra.delete("legacy");
    const qs = extra.toString();
    res.statusCode = 301;
    res.setHeader("Location", `${canonical}${qs ? `?${qs}` : ""}`);
    res.setHeader("Cache-Control", "public, max-age=3600, s-maxage=3600");
    return res.end();
  }

  const html = injectRoot(injectHead(shell, doctorMeta(d)), renderDoctorHtml(d));
  return send(res, 200, html, "public, max-age=0, s-maxage=600, stale-while-revalidate=86400");
}
