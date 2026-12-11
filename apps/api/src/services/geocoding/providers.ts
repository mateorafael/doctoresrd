/**
 * Geocoding providers (address → coordinates) for the consultorio editor.
 *
 * GEOCODER=nominatim (default, no API key): OpenStreetMap Nominatim, used per
 *   https://operations.osmfoundation.org/policies/nominatim/ — identifying
 *   User-Agent with contact, ≤ 1 request/second (enforced by GeocodeService),
 *   results cached, results limited to the Dominican Republic.
 * GEOCODER=google: Google Geocoding API; needs GOOGLE_MAPS_API_KEY. Without the
 *   key we fall back to Nominatim (logged) so geocoding never silently breaks.
 */
import { DEFAULT_REPORTS_TO } from "../problemReports";
import { moduleLogger } from "../../observability/logger";

const log = moduleLogger("geocode");

/** Coordinates and label for an address. */
export type GeocodeResult = {
  /** Human-readable address (Spanish), without the trailing country name. */
  label: string;
  lat: number;
  lng: number;
};

/** A geocoding backend. */
export type GeocodeProvider = {
  readonly name: "nominatim" | "google" | string;
  search(query: string, opts: { limit: number }): Promise<GeocodeResult[]>;
};

/** Upstream failure (network, timeout, non-2xx, bad payload). Never cached. */
export class GeocodeProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeocodeProviderError";
  }
}

type FetchLike = typeof fetch;

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const GOOGLE_GEOCODE_URL = "https://maps.googleapis.com/maps/api/geocode/json";
const UPSTREAM_TIMEOUT_MS = 6000;

/** Contact for the Nominatim User-Agent (policy: identify the app + a way to reach us). */
function geocoderContactEmail(env: NodeJS.ProcessEnv = process.env): string {
  return env.GEOCODER_CONTACT_EMAIL?.trim() || env.REPORTS_TO?.trim() || DEFAULT_REPORTS_TO;
}

/** User-Agent required by Nominatim's usage policy. */
function nominatimUserAgent(env: NodeJS.ProcessEnv = process.env): string {
  return `DoctoresRD/1.0 (+https://www.doctoresrd.com; ${geocoderContactEmail(env)})`;
}

/** Drops the trailing country from a label. */
function stripCountry(label: string): string {
  return label.replace(/,\s*(República Dominicana|Dominican Republic)\s*$/i, "").trim();
}

/** Finite number or null. */
function finite(n: unknown): number | null {
  const v = typeof n === "string" ? Number(n) : n;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Drop duplicates (same label, or the same spot to ~10 m). */
function dedupeResults(results: GeocodeResult[]): GeocodeResult[] {
  const out: GeocodeResult[] = [];
  for (const r of results) {
    const dup = out.some(
      (o) =>
        o.label === r.label ||
        (Math.abs(o.lat - r.lat) < 0.0001 && Math.abs(o.lng - r.lng) < 0.0001)
    );
    if (!dup) out.push(r);
  }
  return out;
}

/** GET JSON (throws on non-2xx). */
async function getJson(fetchImpl: FetchLike, url: string, headers: Record<string, string>): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  } catch (err) {
    throw new GeocodeProviderError(`upstream unreachable: ${(err as Error)?.message ?? err}`);
  }
  if (!res.ok) throw new GeocodeProviderError(`upstream HTTP ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new GeocodeProviderError("upstream returned invalid JSON");
  }
}

/** OpenStreetMap Nominatim provider (limited to the DR). */
export function createNominatimProvider(opts: {
  fetchImpl?: FetchLike;
  baseUrl?: string;
  userAgent?: string;
  email?: string;
} = {}): GeocodeProvider {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const baseUrl = opts.baseUrl ?? NOMINATIM_URL;
  const userAgent = opts.userAgent ?? nominatimUserAgent();
  const email = opts.email ?? geocoderContactEmail();
  return {
    name: "nominatim",
    async search(query, { limit }) {
      const params = new URLSearchParams({
        q: query,
        format: "jsonv2",
        countrycodes: "do",
        "accept-language": "es",
        limit: String(limit),
        email,
      });
      const data = await getJson(fetchImpl, `${baseUrl}?${params}`, {
        "User-Agent": userAgent,
        Accept: "application/json",
        "Accept-Language": "es",
      });
      if (!Array.isArray(data)) throw new GeocodeProviderError("unexpected Nominatim payload");
      const results: GeocodeResult[] = [];
      for (const row of data as Array<Record<string, unknown>>) {
        const lat = finite(row.lat);
        const lng = finite(row.lon);
        const label = typeof row.display_name === "string" ? stripCountry(row.display_name) : "";
        if (lat === null || lng === null || !label) continue;
        results.push({ label, lat, lng });
      }
      return dedupeResults(results).slice(0, limit);
    },
  };
}

/** Google Geocoding provider. */
function createGoogleProvider(opts: { apiKey: string; fetchImpl?: FetchLike; baseUrl?: string }): GeocodeProvider {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const baseUrl = opts.baseUrl ?? GOOGLE_GEOCODE_URL;
  return {
    name: "google",
    async search(query, { limit }) {
      const params = new URLSearchParams({
        address: query,
        components: "country:DO",
        region: "do",
        language: "es",
        key: opts.apiKey,
      });
      const data = (await getJson(fetchImpl, `${baseUrl}?${params}`, { Accept: "application/json" })) as {
        status?: string;
        results?: Array<{ formatted_address?: string; geometry?: { location?: { lat?: number; lng?: number } } }>;
      };
      if (data?.status === "ZERO_RESULTS") return [];
      if (data?.status !== "OK" || !Array.isArray(data.results)) {
        throw new GeocodeProviderError(`Google geocoder status ${data?.status ?? "?"}`);
      }
      const results: GeocodeResult[] = [];
      for (const r of data.results) {
        const lat = finite(r.geometry?.location?.lat);
        const lng = finite(r.geometry?.location?.lng);
        const label = r.formatted_address ? stripCountry(r.formatted_address) : "";
        if (lat === null || lng === null || !label) continue;
        results.push({ label, lat, lng });
      }
      return dedupeResults(results).slice(0, limit);
    },
  };
}

/** Provider from env: GEOCODER=nominatim (default) | google (+ GOOGLE_MAPS_API_KEY). */
export function createProviderFromEnv(env: NodeJS.ProcessEnv = process.env, fetchImpl?: FetchLike): GeocodeProvider {
  const choice = (env.GEOCODER ?? "nominatim").trim().toLowerCase() || "nominatim";
  if (choice === "google") {
    const apiKey = env.GOOGLE_MAPS_API_KEY?.trim();
    if (apiKey) return createGoogleProvider({ apiKey, fetchImpl });
    log.warn("GEOCODER=google but GOOGLE_MAPS_API_KEY is empty; using Nominatim");
  } else if (choice !== "nominatim") {
    log.warn(`unknown GEOCODER=${choice}; using Nominatim`);
  }
  return createNominatimProvider({
    fetchImpl,
    userAgent: nominatimUserAgent(env),
    email: geocoderContactEmail(env),
  });
}
