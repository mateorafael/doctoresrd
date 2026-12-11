/**
 * GeocodeService: cache + global throttle in front of a GeocodeProvider.
 *
 * - In-memory LRU-ish cache keyed by the normalized query (hits never reach
 *   the provider). Empty answers are cached too, for less time.
 * - Global throttle: upstream calls start at least `minIntervalMs` apart
 *   (Nominatim policy: max 1 request/second for the whole app). Calls queue up;
 *   if the queue would make a caller wait longer than `maxQueueWaitMs`, it is
 *   rejected with GeocodeBusyError instead of piling up.
 * - Identical concurrent queries share one upstream call.
 */
import {
  createProviderFromEnv,
  type GeocodeProvider,
  type GeocodeResult,
} from "./providers";

/** Provider is rate limited; try later. */
export class GeocodeBusyError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super("geocoder busy");
    this.name = "GeocodeBusyError";
  }
}

type GeocodeOutcome = { results: GeocodeResult[]; cached: boolean };

type GeocodeServiceOptions = {
  minIntervalMs?: number;
  maxQueueWaitMs?: number;
  cacheTtlMs?: number;
  emptyCacheTtlMs?: number;
  cacheMaxEntries?: number;
  limit?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

const GEOCODE_RESULT_LIMIT = 5;

/** Cache key: case/spacing/punctuation-insensitive. */
export function normalizeGeocodeQuery(q: string): string {
  return q
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\s,;]+/g, " ")
    .trim();
}

/** Geocoding with cache and one request at a time to the provider. */
export class GeocodeService {
  readonly minIntervalMs: number;
  readonly maxQueueWaitMs: number;
  private cacheTtlMs: number;
  private emptyCacheTtlMs: number;
  private cacheMaxEntries: number;
  private limit: number;
  private now: () => number;
  private sleep: (ms: number) => Promise<void>;
  private cache = new Map<string, { results: GeocodeResult[]; expires: number }>();
  private inflight = new Map<string, Promise<GeocodeResult[]>>();
  /** When the most recently scheduled upstream call starts (ms epoch). */
  private lastStart = Number.NEGATIVE_INFINITY;
  /** Upstream calls made (for tests / diagnostics). */
  upstreamCalls = 0;

  constructor(readonly provider: GeocodeProvider, opts: GeocodeServiceOptions = {}) {
    this.minIntervalMs = opts.minIntervalMs ?? 1000;
    this.maxQueueWaitMs = opts.maxQueueWaitMs ?? 8000;
    this.cacheTtlMs = opts.cacheTtlMs ?? 7 * 24 * 60 * 60 * 1000;
    this.emptyCacheTtlMs = opts.emptyCacheTtlMs ?? 60 * 60 * 1000;
    this.cacheMaxEntries = opts.cacheMaxEntries ?? 1000;
    this.limit = opts.limit ?? GEOCODE_RESULT_LIMIT;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  get providerName(): string {
    return this.provider.name;
  }

  async geocode(query: string): Promise<GeocodeOutcome> {
    const key = normalizeGeocodeQuery(query);
    const hit = this.cache.get(key);
    if (hit && hit.expires > this.now()) {
      // Refresh recency so frequently used entries survive eviction.
      this.cache.delete(key);
      this.cache.set(key, hit);
      return { results: hit.results, cached: true };
    }
    if (hit) this.cache.delete(key);

    const pending = this.inflight.get(key);
    if (pending) return { results: await pending, cached: false };

    const task = this.throttled(() => this.provider.search(query.trim(), { limit: this.limit }));
    this.inflight.set(key, task);
    try {
      const results = await task;
      this.store(key, results);
      return { results, cached: false };
    } finally {
      this.inflight.delete(key);
    }
  }

  private async throttled<T>(fn: () => Promise<T>): Promise<T> {
    const now = this.now();
    const start = Math.max(now, this.lastStart + this.minIntervalMs);
    const wait = start - now;
    if (wait > this.maxQueueWaitMs) {
      throw new GeocodeBusyError(Math.max(1, Math.ceil(wait / 1000)));
    }
    this.lastStart = start;
    if (wait > 0) await this.sleep(wait);
    this.upstreamCalls += 1;
    return fn();
  }

  private store(key: string, results: GeocodeResult[]): void {
    const ttl = results.length ? this.cacheTtlMs : this.emptyCacheTtlMs;
    this.cache.set(key, { results, expires: this.now() + ttl });
    while (this.cache.size > this.cacheMaxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  clearCache(): void {
    this.cache.clear();
  }
}

let service: GeocodeService | null = null;

/** Shared geocoding service. */
export function getGeocodeService(): GeocodeService {
  if (!service) service = new GeocodeService(createProviderFromEnv());
  return service;
}

/** Tests: swap in a service with a mock provider (null → rebuild from env). */
export function setGeocodeServiceForTests(next: GeocodeService | null): void {
  service = next;
}
