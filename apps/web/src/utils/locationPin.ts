/**
 * Item 19: consultorio map pin. Pure helpers shared by the editor and the
 * (lazy-loaded) Leaflet map, so they're testable without a DOM or Leaflet.
 */
import { parseCoord, splitCoordPair, type LocationDraft } from "./locationDraft";

/** Coordinates. */
export type LatLng = { lat: number; lng: number };
/** Geocoding match. */
export type GeocodeMatch = { label: string; lat: number; lng: number };

/** Geocode after the doctor stops typing for this long (or on blur). */
export const GEOCODE_DEBOUNCE_MS = 800;
/** Don't geocode addresses shorter than this (too vague, wastes the 1 req/s budget). */
const GEOCODE_MIN_ADDRESS = 6;
/** Whole Dominican Republic when there's no pin yet. */
export const DR_DEFAULT_VIEW = { center: { lat: 18.8, lng: -70.3 }, zoom: 7 } as const;
/** Zoom when a pin is placed. */
export const PIN_ZOOM = 17;
/** Results farther apart than this are "different places" → let the doctor choose. */
const AMBIGUOUS_SPREAD_KM = 0.3;

/** Text we geocode: address + optional city/sector; null when too short. */
export function geocodeQuery(draft: Pick<LocationDraft, "address" | "city">): string | null {
  const address = draft.address.replace(/\s+/g, " ").trim();
  if (address.length < GEOCODE_MIN_ADDRESS) return null;
  const city = draft.city.replace(/\s+/g, " ").trim();
  return city && !address.toLowerCase().includes(city.toLowerCase()) ? `${address}, ${city}` : address;
}

/** Leaflet can report longitudes outside ±180 after panning around the globe. */
function normalizeLatLng(lat: number, lng: number): LatLng {
  const clampedLat = Math.max(-90, Math.min(90, lat));
  const wrappedLng = ((((lng + 180) % 360) + 360) % 360) - 180;
  return { lat: clampedLat, lng: wrappedLng };
}

/** Draft with the pin at lat/lng (6 decimals ≈ 10 cm, what the manual boxes show). */
export function withPin(draft: LocationDraft, lat: number, lng: number): LocationDraft {
  const p = normalizeLatLng(lat, lng);
  return { ...draft, lat: p.lat.toFixed(6), lng: p.lng.toFixed(6) };
}

/** Picking a geocoding match puts the pin there. */
export function applyGeocodeMatch(draft: LocationDraft, match: GeocodeMatch): LocationDraft {
  return withPin(draft, match.lat, match.lng);
}

/** Form state without the pin. */
export function withoutPin(draft: LocationDraft): LocationDraft {
  return { ...draft, lat: "", lng: "" };
}

/** Pin position from the draft's lat/lng text (supports a pasted "lat, lng"), or null. */
export function draftPin(draft: Pick<LocationDraft, "lat" | "lng">): LatLng | null {
  let latText = draft.lat.trim();
  let lngText = draft.lng.trim();
  if (latText === "" || lngText === "") {
    const pair = splitCoordPair(latText || lngText);
    if (!pair) return null;
    [latText, lngText] = pair;
  }
  const lat = parseCoord(latText);
  const lng = parseCoord(lngText);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return null;
  }
  return { lat, lng };
}

/** Distance in km (haversine). */
function distanceKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Several matches in clearly different places. */
export function isAmbiguous(results: GeocodeMatch[]): boolean {
  if (results.length < 2) return false;
  const first = results[0]!;
  return results.some((r) => distanceKm(first, r) > AMBIGUOUS_SPREAD_KM);
}

type GeocodePlan =
  | { status: "none" }
  | { status: "placed"; match: GeocodeMatch }
  | { status: "choices"; choices: GeocodeMatch[] };

/**
 * What to do with geocoding results:
 * - nothing found → ask for a manual pin;
 * - one place (or several labels for the same spot) → place the pin, unless
 *   the doctor already positioned it by hand (then only suggest);
 * - clearly different places → list them (max 5) and let the doctor pick.
 */
export function planGeocodeOutcome(results: GeocodeMatch[], opts: { pinLocked: boolean }): GeocodePlan {
  const list = results.slice(0, 5);
  if (!list.length) return { status: "none" };
  if (!opts.pinLocked && !isAmbiguous(list)) return { status: "placed", match: list[0]! };
  return { status: "choices", choices: isAmbiguous(list) ? list : [list[0]!] };
}

/** Geocoding error text keys. */
export type GeocodeErrorKey = "geocodeErrBusy" | "geocodeErrUnavailable" | "locationErrSession";

/** Text key for a geocoding error. */
export function geocodeErrorKey(err: { status?: number; code?: string } | null | undefined): GeocodeErrorKey {
  if (err?.status === 401 || err?.status === 403) return "locationErrSession";
  if (err?.status === 429 || err?.status === 503 || err?.code === "GEOCODE_RATE_LIMITED" || err?.code === "GEOCODE_BUSY") {
    return "geocodeErrBusy";
  }
  return "geocodeErrUnavailable";
}

/** Leaflet marker events → onMove(lat, lng) (dragend reads the marker's final position). */
export function pinMarkerHandlers(onMove: (lat: number, lng: number) => void) {
  return {
    dragend(e: { target: { getLatLng(): LatLng } }) {
      const ll = e.target.getLatLng();
      onMove(ll.lat, ll.lng);
    },
  };
}

/** Leaflet map click → onMove(lat, lng) (clicking the map moves the pin). */
export function mapClickToPin(onMove: (lat: number, lng: number) => void) {
  return (e: { latlng: LatLng }) => onMove(e.latlng.lat, e.latlng.lng);
}
