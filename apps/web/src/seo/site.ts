/**
 * Site-wide SEO constants. Pure module (no React, no Vite env): it is shared by the
 * client, the build-time prerender (scripts/prerender.mjs) and the Vercel functions
 * in apps/web/api/, so keep imports relative with a `.js` suffix.
 */
export const SITE_URL = "https://www.doctoresrd.com";
export const SITE_NAME = "DoctoresRD";
export const SITE_LOCALE = "es_DO";
export const SITE_LANG = "es-DO";
export const COUNTRY_NAME = "República Dominicana";
export const OG_IMAGE_PATH = "/og-image.jpg";
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;
export const LOGO_PATH = "/logo-doctoresrd.jpg";
export const ICON_PATH = "/icon-512.png";
export const LEGAL_NAME = "Rafael Mateo, persona física";
export const DEFAULT_DESCRIPTION =
  "Busca doctor en República Dominicana y agenda tu cita médica en línea: pediatras, ginecólogos, cardiólogos, dermatólogos y más especialistas cerca de ti en DoctoresRD.";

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
