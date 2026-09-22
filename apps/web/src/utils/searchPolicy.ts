import type { GeoResult } from "./geolocation";

export type LocationNoteKey =
  | "locationUsing"
  | "locationDenied"
  | "locationUnavailable"
  | "locationUnsupported";

export type SearchOrigin = {
  lat?: number;
  lng?: number;
  /** Soft status note (never a hard error). */
  locationNoteKey: LocationNoteKey;
  /** Send radiusMiles only when coords exist; unlimited (0) still applies then. */
  applyRadius: boolean;
};

/**
 * Map geolocation to search origin.
 *
 * Product rules:
 * - Missing / denied / unavailable geo NEVER blocks search.
 * - Without coords → nationwide public doctors (other filters still apply).
 * - With coords → default / preset radius applies; 0 = Sin límite (no distance filter).
 */
export function searchOriginFromGeo(geo: GeoResult): SearchOrigin {
  if (geo.status === "ok") {
    return {
      lat: geo.lat,
      lng: geo.lng,
      locationNoteKey: "locationUsing",
      applyRadius: true,
    };
  }

  const locationNoteKey: LocationNoteKey =
    geo.status === "denied"
      ? "locationDenied"
      : geo.status === "unsupported"
        ? "locationUnsupported"
        : "locationUnavailable";

  return { locationNoteKey, applyRadius: false };
}

/**
 * Hard-block gate used by HomePage before calling the API.
 * Always allows search — city is optional; no-geo is nationwide.
 */
export function shouldBlockSearchForMissingGeo(_args: {
  city: string;
  geoOk: boolean;
}): boolean {
  return false;
}

/**
 * Radius query value for the API. Preserves 0 (Sin límite); must not treat 0 as falsy.
 */
export function radiusMilesForApi(
  radiusMiles: number,
  applyRadius: boolean
): number | undefined {
  if (!applyRadius) return undefined;
  return radiusMiles;
}
