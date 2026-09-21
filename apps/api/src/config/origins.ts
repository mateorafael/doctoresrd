/**
 * Frontend / CORS origin helpers.
 *
 * FRONTEND_URL — primary SPA origin (Stripe redirects). May be a single URL
 *   or a comma-separated list (first entry is primary for redirects).
 * CORS_ORIGINS — optional extra comma-separated origins allowed by CORS
 *   (e.g. www, Vercel preview, localhost).
 */

function splitOrigins(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** First FRONTEND_URL entry — used for Stripe success/cancel redirects. */
export function getPrimaryFrontendUrl(): string {
  const primary = splitOrigins(process.env.FRONTEND_URL)[0];
  return primary ?? "http://localhost:5173";
}

/** Allowed browser origins for CORS (FRONTEND_URL ∪ CORS_ORIGINS). */
export function getAllowedCorsOrigins(): string[] {
  const merged = [
    ...splitOrigins(process.env.FRONTEND_URL),
    ...splitOrigins(process.env.CORS_ORIGINS),
  ];
  if (merged.length === 0) {
    return ["http://localhost:5173"];
  }
  return [...new Set(merged)];
}
