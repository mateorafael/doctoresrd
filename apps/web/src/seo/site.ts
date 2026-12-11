/**
 * Site-wide SEO constants. Pure module (no React, no Vite env): it is shared by the
 * client, the build-time prerender (scripts/prerender.mjs) and the Vercel functions
 * in apps/web/api/, so keep imports relative with a `.js` suffix.
 */
declare const process: { env?: Record<string, string | undefined> } | undefined;
/** Canonical origin. The demo copy sets SITE_URL (Vercel functions / prerender); the browser bundle is rewritten by scripts/demoize.mjs. */
export const SITE_URL = (
  (typeof process !== "undefined" ? process?.env?.SITE_URL?.trim() : "") || "https://www.doctoresrd.com"
).replace(/\/+$/, "");
/** Site name. */
export const SITE_NAME = "DoctoresRD";
/** Open Graph locale. */
export const SITE_LOCALE = "es_DO";
/** HTML lang. */
export const SITE_LANG = "es-DO";
/** Country name. */
export const COUNTRY_NAME = "República Dominicana";
/** Share image path. */
export const OG_IMAGE_PATH = "/og-image.jpg";
/** Share image width. */
export const OG_IMAGE_WIDTH = 1200;
/** Share image height. */
export const OG_IMAGE_HEIGHT = 630;
/** Logo path. */
export const LOGO_PATH = "/logo-doctoresrd.jpg";
/** App icon path. */
export const ICON_PATH = "/icon-512.png";
/** Name used in structured data. */
export const LEGAL_NAME = "DoctoresRD.com";
/** Default meta description. */
export const DEFAULT_DESCRIPTION =
  "Busca doctor en República Dominicana y agenda tu cita médica en línea: pediatras, ginecólogos, cardiólogos, dermatólogos y más especialistas cerca de ti en DoctoresRD.";

/** Absolute URL of a path. */
export function absoluteUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${SITE_URL}${path.startsWith("/") ? "" : "/"}${path}`;
}

/** Lowercase ASCII slug: "Dra. María Pérez" -> "dra-maria-perez". */
export function slugify(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/ñ/g, "n")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
}

/** Public, indexable doctor profile path: /doctores/{id}/{name-slug}. */
export function doctorPath(d: { id: string; name: string; specialtyNameEs?: string }): string {
  const slug = slugify(d.name) || "perfil";
  return `/doctores/${encodeURIComponent(d.id)}/${slug}`;
}
