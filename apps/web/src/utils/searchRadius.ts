/**
 * Mirrors @doctoresrd/shared search-radius constants for the web bundle
 * (Vite resolves shared as CJS; keep UI values in sync with the API).
 */

/** Default doctor search radius (miles) when location is available. */
export const DEFAULT_SEARCH_RADIUS_MILES = 5;

/** Finite radius presets: 5 (default), 10, 15, 100 millas. */
export const SEARCH_RADIUS_OPTIONS_MILES = [5, 10, 15, 100] as const;

/** "Sin límite" — no distance exclusion (API: radiusMiles=0). */
export const SEARCH_RADIUS_UNLIMITED_MILES = 0;
