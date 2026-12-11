/**
 * Consultorio editor draft → API payload (mirrors apps/api locationInput).
 *
 * Only name + address are required. Latitude/longitude are optional: without
 * them the consultorio is saved and shown on the profile, but it won't appear
 * in distance searches until it's located. Invalid coordinates are reported,
 * never silently dropped.
 */

export type LocationDraft = {
  name: string;
  address: string;
  city: string;
  phone: string;
  lat: string;
  lng: string;
};

/** Location as sent to the API. */
export type LocationPayload = {
  name: string;
  address: string;
  /** "" clears the optional city/sector. */
  city: string;
  /** null clears the phone. */
  phone: string | null;
  /** null = no map location (clears a previous pin on edit). */
  lat: number | null;
  lng: number | null;
};

type LocationDraftErrorKey =
  | "locationErrRequired"
  | "locationErrCoordsIncomplete"
  | "locationErrCoordsInvalid";

type LocationDraftResult =
  | { ok: true; payload: LocationPayload; hasCoords: boolean }
  | { ok: false; errorKey: LocationDraftErrorKey; field: keyof LocationDraft };

/** Empty location form. */
export const emptyLocationDraft = (): LocationDraft => ({
  name: "",
  address: "",
  city: "",
  phone: "",
  lat: "",
  lng: "",
});

/** "18.47" / "18,47" → 18.47; NaN when not a plain decimal number. */
export function parseCoord(raw: string): number {
  const s = raw.trim().replace(",", ".");
  if (!/^[-+]?\d+(\.\d+)?$/.test(s)) return Number.NaN;
  return Number(s);
}

/**
 * A pair pasted from Google Maps ("18.4725, -69.9392" or "18.4725 -69.9392")
 * → [lat, lng] strings; null when the text isn't a pair.
 */
export function splitCoordPair(raw: string): [string, string] | null {
  const m = raw
    .trim()
    .match(/^\(?\s*([-+]?\d+(?:\.\d+)?)\s*[,;\s]\s*([-+]?\d+(?:\.\d+)?)\s*\)?$/);
  return m ? [m[1]!, m[2]!] : null;
}

/** Whether coordinates are set. */
export function hasMapCoords(loc: { lat?: number | null; lng?: number | null }): boolean {
  return (
    typeof loc.lat === "number" &&
    typeof loc.lng === "number" &&
    Number.isFinite(loc.lat) &&
    Number.isFinite(loc.lng)
  );
}

/** Form state from a saved location. */
export function locationDraftFrom(loc: {
  name: string;
  address: string;
  city?: string | null;
  phone?: string | null;
  lat?: number | null;
  lng?: number | null;
}): LocationDraft {
  const coords = hasMapCoords(loc);
  return {
    name: loc.name,
    address: loc.address,
    city: loc.city ?? "",
    phone: loc.phone ?? "",
    lat: coords ? String(loc.lat) : "",
    lng: coords ? String(loc.lng) : "",
  };
}

/** Validates the form and builds the payload. */
export function locationDraftToPayload(draft: LocationDraft): LocationDraftResult {
  const name = draft.name.trim();
  const address = draft.address.trim();
  if (!name) return { ok: false, errorKey: "locationErrRequired", field: "name" };
  if (!address) return { ok: false, errorKey: "locationErrRequired", field: "address" };

  let latText = draft.lat.trim();
  let lngText = draft.lng.trim();
  // Whole "lat, lng" pasted into one box.
  if (lngText === "" || latText === "") {
    const pair = splitCoordPair(latText || lngText);
    if (pair) [latText, lngText] = pair;
  }

  let lat: number | null = null;
  let lng: number | null = null;
  if (latText !== "" || lngText !== "") {
    if (latText === "") return { ok: false, errorKey: "locationErrCoordsIncomplete", field: "lat" };
    if (lngText === "") return { ok: false, errorKey: "locationErrCoordsIncomplete", field: "lng" };
    lat = parseCoord(latText);
    lng = parseCoord(lngText);
    if (!Number.isFinite(lat) || Math.abs(lat) > 90) {
      return { ok: false, errorKey: "locationErrCoordsInvalid", field: "lat" };
    }
    if (!Number.isFinite(lng) || Math.abs(lng) > 180) {
      return { ok: false, errorKey: "locationErrCoordsInvalid", field: "lng" };
    }
  }

  return {
    ok: true,
    hasCoords: lat !== null && lng !== null,
    payload: {
      name,
      address,
      city: draft.city.trim(),
      phone: draft.phone.trim() || null,
      lat,
      lng,
    },
  };
}

/** i18n key for a failed consultorio request (API messages are Spanish-only). */
export function locationApiErrorKey(
  err: { status?: number; code?: string } | null | undefined,
  action: "save" | "remove"
):
  | LocationDraftErrorKey
  | "locationErrNotFound"
  | "locationErrNetwork"
  | "locationErrSession"
  | "locationErrSave"
  | "locationErrRemove" {
  switch (err?.code) {
    case "LOCATION_FIELDS_REQUIRED":
      return "locationErrRequired";
    case "LOCATION_COORDS_INCOMPLETE":
      return "locationErrCoordsIncomplete";
    case "LOCATION_INVALID_COORDS":
      return "locationErrCoordsInvalid";
    case "LOCATION_NOT_FOUND":
      return "locationErrNotFound";
    case "NETWORK_ERROR":
      return "locationErrNetwork";
  }
  if (err?.status === 401 || err?.status === 403) return "locationErrSession";
  return action === "remove" ? "locationErrRemove" : "locationErrSave";
}
