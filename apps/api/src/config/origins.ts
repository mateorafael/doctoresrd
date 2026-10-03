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

/** True for http://localhost / 127.0.0.1 style dev origins. */
export function isLocalDevOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    return ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

/**
 * Allowed browser origins for CORS (FRONTEND_URL ∪ CORS_ORIGINS), exact match.
 * In production only https origins are kept (no localhost / plain http) unless
 * ALLOW_INSECURE_CORS_ORIGINS=true.
 */
export function getAllowedCorsOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  const merged = [
    ...splitOrigins(env.FRONTEND_URL),
    ...splitOrigins(env.CORS_ORIGINS),
  ].map((o) => o.replace(/\/+$/, ""));
  if (merged.length === 0) {
    return ["http://localhost:5173"];
  }
  const prod = env.NODE_ENV === "production" && env.ALLOW_INSECURE_CORS_ORIGINS?.trim().toLowerCase() !== "true";
  const filtered = prod
    ? merged.filter((o) => o.startsWith("https://") && !isLocalDevOrigin(o) && !o.includes("*"))
    : merged;
  return [...new Set(filtered)];
}
