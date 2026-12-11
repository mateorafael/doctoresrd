/**
 * Consultorio (practice location) input validation for
 * POST/PUT /doctors/me/locations.
 *
 * Only name + address are required. Coordinates are optional (a consultorio
 * without them is saved and shown, it just doesn't take part in distance
 * search until located), but when sent they must be a valid lat/lng pair:
 * we never silently drop a bad value.
 */

type LocationInputErrorCode =
  | "LOCATION_FIELDS_REQUIRED"
  | "LOCATION_COORDS_INCOMPLETE"
  | "LOCATION_INVALID_COORDS"
  | "LOCATION_FIELD_TOO_LONG";

/** Max characters per consultorio text field. */
export const LOCATION_FIELD_MAX: Record<"name" | "address" | "city" | "phone", number> = {
  name: 120,
  address: 300,
  city: 100,
  phone: 40,
};

/** Spanish messages for location errors. */
export const LOCATION_ERROR_MESSAGES: Record<LocationInputErrorCode, string> = {
  LOCATION_FIELDS_REQUIRED: "Escribe el nombre y la dirección del consultorio.",
  LOCATION_COORDS_INCOMPLETE:
    "Escribe la latitud y la longitud juntas, o deja ambas vacías para guardar el consultorio sin ubicación en el mapa.",
  LOCATION_INVALID_COORDS:
    "Coordenadas inválidas: la latitud va de -90 a 90 y la longitud de -180 a 180 (ej.: 18.4725 y -69.9392).",
  LOCATION_FIELD_TOO_LONG:
    "Un campo del consultorio es demasiado largo: nombre (máx. 120), dirección (300), ciudad (100), teléfono (40).",
};

type LocationFields = {
  name?: string;
  address?: string;
  /** undefined = clear / not set. Only meaningful when `hasCity`. */
  city?: string;
  hasCity: boolean;
  phone?: string;
  hasPhone: boolean;
  lat?: number;
  lng?: number;
  /** True when the body mentions lat or lng (so PUT can set or clear them). */
  hasCoords: boolean;
};

type LocationInputResult =
  | { ok: true; value: LocationFields }
  | { ok: false; code: LocationInputErrorCode; error: string };

/** Failed result. */
function fail(code: LocationInputErrorCode): LocationInputResult {
  return { ok: false, code, error: LOCATION_ERROR_MESSAGES[code] };
}

/** Empty or whitespace. */
function blank(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === "string" && v.trim() === "");
}

/** Number from a number or a string ("18.47" or "18,47"); NaN when not numeric. */
function toCoord(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    const s = v.trim().replace(",", ".");
    if (!/^[-+]?\d+(\.\d+)?$/.test(s)) return Number.NaN;
    return Number(s);
  }
  return Number.NaN;
}

/** Trimmed text or undefined. */
function optionalText(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  const s = String(v).trim();
  return s || undefined;
}

/**
 * Parse a consultorio body. `partial` (PUT) only validates the fields present;
 * a create (POST) requires name + address.
 */
export function parseLocationInput(
  raw: unknown,
  opts: { partial: boolean }
): LocationInputResult {
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined;

  const out: LocationFields = { hasCity: false, hasPhone: false, hasCoords: false };

  for (const key of ["name", "address"] as const) {
    if (!opts.partial || has(key)) {
      const v = typeof body[key] === "string" || typeof body[key] === "number"
        ? String(body[key]).trim()
        : "";
      if (!v) return fail("LOCATION_FIELDS_REQUIRED");
      out[key] = v;
    }
  }

  if (has("city") || body.city === null) {
    out.hasCity = true;
    out.city = optionalText(body.city);
  }
  if (has("phone") || body.phone === null) {
    out.hasPhone = true;
    out.phone = optionalText(body.phone);
  }

  const latGiven = "lat" in body;
  const lngGiven = "lng" in body;
  if (latGiven || lngGiven) {
    const latBlank = blank(body.lat);
    const lngBlank = blank(body.lng);
    if (latBlank && lngBlank) {
      // Both empty/null: no map location (a PUT clears any previous pin).
      out.hasCoords = true;
      out.lat = undefined;
      out.lng = undefined;
    } else if (latBlank || lngBlank) {
      return fail("LOCATION_COORDS_INCOMPLETE");
    } else {
      const lat = toCoord(body.lat);
      const lng = toCoord(body.lng);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        Math.abs(lat) > 90 ||
        Math.abs(lng) > 180
      ) {
        return fail("LOCATION_INVALID_COORDS");
      }
      out.hasCoords = true;
      out.lat = lat;
      out.lng = lng;
    }
  }

  for (const key of ["name", "address", "city", "phone"] as const) {
    const v = out[key];
    if (typeof v === "string" && v.length > LOCATION_FIELD_MAX[key]) return fail("LOCATION_FIELD_TOO_LONG");
  }

  return { ok: true, value: out };
}
