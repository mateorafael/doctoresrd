/**
 * Map links for doctor locations.
 */
import type { PracticeLocation } from "../types";

/** Full query: clinic name, street, city, country. */
function locationQuery(loc: PracticeLocation): string {
  return [loc.name, loc.address, loc.city, "República Dominicana"]
    .filter((p) => p && String(p).trim())
    .join(", ");
}

/** Whether a location has coordinates. */
function hasCoords(loc: PracticeLocation): boolean {
  return (
    loc.lat != null &&
    loc.lng != null &&
    Number.isFinite(loc.lat) &&
    Number.isFinite(loc.lng) &&
    Math.abs(loc.lat) > 0.01 &&
    Math.abs(loc.lng) > 0.01
  );
}

/** External Google Maps link for a practice location. */
export function mapsSearchUrl(loc: PracticeLocation): string {
  const q = hasCoords(loc)
    ? `${locationQuery(loc)} @${loc.lat},${loc.lng}`
    : locationQuery(loc);
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

/**
 * Keyless iframe embed pinned to the practice.
 * Always uses a non-empty `q=` with address (+ lat,lng when available).
 */
export function mapsEmbedUrl(loc: PracticeLocation): string {
  const q = hasCoords(loc)
    ? `${locationQuery(loc)} @${loc.lat},${loc.lng}`
    : locationQuery(loc);
  return `https://www.google.com/maps?q=${encodeURIComponent(q)}&hl=es&z=16&output=embed`;
}
