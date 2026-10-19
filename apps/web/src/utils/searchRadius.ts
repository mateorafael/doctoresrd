/**
 * Mirrors @doctoresrd/shared search-radius constants for the web bundle
 * (Vite resolves shared as CJS; keep UI values in sync with the API).
 */

/** Default doctor search radius (km) when location is available. */
export const DEFAULT_SEARCH_RADIUS_KM = 10;

/** Finite radius presets: 5, 10 (default), 25, 50, 100 km. */
export const SEARCH_RADIUS_OPTIONS_KM = [5, 10, 25, 50, 100] as const;

/** "Sin límite" — no distance exclusion (API: radiusKm=0). */
export const SEARCH_RADIUS_UNLIMITED_KM = 0;
