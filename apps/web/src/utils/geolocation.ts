/** Browser geolocation helpers for location-aware doctor search. */

const GEO_STORAGE_KEY = "doctoresrd-geo";

export type CachedGeo = {
  lat: number;
  lng: number;
  /** ISO timestamp when coords were captured. */
  at: string;
};

export type GeoResult =
  | { status: "ok"; lat: number; lng: number; fromCache?: boolean }
  | { status: "denied" }
  | { status: "unavailable" }
  | { status: "unsupported" };

export function loadCachedGeo(): CachedGeo | null {
  try {
    const raw = localStorage.getItem(GEO_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedGeo;
    if (
      typeof parsed?.lat === "number" &&
      typeof parsed?.lng === "number" &&
      Number.isFinite(parsed.lat) &&
      Number.isFinite(parsed.lng)
    ) {
      return parsed;
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function saveCachedGeo(lat: number, lng: number): void {
  try {
    const payload: CachedGeo = { lat, lng, at: new Date().toISOString() };
    localStorage.setItem(GEO_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    /* ignore */
  }
}

export function clearCachedGeo(): void {
  try {
    localStorage.removeItem(GEO_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Resolve the user's location: prefer a stored consent/coords cache, else
 * request browser geolocation (prompts on first use).
 */
export function resolveUserLocation(opts?: {
  /** When true, skip cache and prompt again. */
  forceRefresh?: boolean;
  timeoutMs?: number;
}): Promise<GeoResult> {
  if (!opts?.forceRefresh) {
    const cached = loadCachedGeo();
    if (cached) {
      return Promise.resolve({
        status: "ok",
        lat: cached.lat,
        lng: cached.lng,
        fromCache: true,
      });
    }
  }

  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return Promise.resolve({ status: "unsupported" });
  }

  const timeoutMs = opts?.timeoutMs ?? 12_000;

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        saveCachedGeo(lat, lng);
        resolve({ status: "ok", lat, lng, fromCache: false });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          resolve({ status: "denied" });
        } else {
          resolve({ status: "unavailable" });
        }
      },
      {
        enableHighAccuracy: false,
        timeout: timeoutMs,
        maximumAge: 5 * 60 * 1000,
      }
    );
  });
}
