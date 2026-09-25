import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { Server } from "node:http";
import express from "express";
import { signToken } from "../middleware/auth";
import {
  GEOCODE_PER_USER_PER_MINUTE,
  geocodeRouter,
  geocodeUserLimiter,
} from "../routes/geocode";
import {
  GeocodeProviderError,
  createNominatimProvider,
  createProviderFromEnv,
  type GeocodeProvider,
  type GeocodeResult,
} from "../services/geocoding/providers";
import {
  GeocodeBusyError,
  GeocodeService,
  normalizeGeocodeQuery,
  setGeocodeServiceForTests,
} from "../services/geocoding/service";

/** Item 19: consultorio address → map pin, geocoded only through our API. */

const CHURCHILL: GeocodeResult = {
  label: "1099, Avenida Winston Churchill, Polígono Central, Santo Domingo de Guzmán, Distrito Nacional",
  lat: 18.4696,
  lng: -69.9394,
};

type MockProvider = GeocodeProvider & { calls: string[] };

function mockProvider(impl: (q: string) => Promise<GeocodeResult[]>): MockProvider {
  const calls: string[] = [];
  return {
    name: "mock",
    calls,
    async search(q) {
      calls.push(q);
      return impl(q);
    },
  };
}

function tokenFor(sub: string, role: "doctor" | "admin" = "doctor"): string {
  return signToken({ sub, role, email: `${sub}@example.com` });
}

async function withApp(run: (get: (q: string, token?: string | null) => Promise<{ status: number; json: any; headers: Headers }>) => Promise<void>) {
  const app = express();
  app.use("/geocode", geocodeRouter);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  const base = `http://127.0.0.1:${addr.port}`;
  try {
    await run(async (q, token = tokenFor("doc-1")) => {
      const res = await fetch(`${base}/geocode?q=${encodeURIComponent(q)}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      return { status: res.status, json: await res.json(), headers: res.headers };
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

/** Instant throttle so route tests don't sleep. */
const fast = { minIntervalMs: 0 };

beforeEach(() => geocodeUserLimiter.reset());
afterEach(() => setGeocodeServiceForTests(null));

describe("GET /geocode (route)", () => {
  it("requires a doctor token", async () => {
    const provider = mockProvider(async () => [CHURCHILL]);
    setGeocodeServiceForTests(new GeocodeService(provider, fast));
    await withApp(async (get) => {
      assert.equal((await get("Av. Winston Churchill 1099", null)).status, 401);
      assert.equal((await get("Av. Winston Churchill 1099", "not-a-jwt")).status, 401);
      assert.equal((await get("Av. Winston Churchill 1099", tokenFor("admin", "admin"))).status, 403);
    });
    assert.equal(provider.calls.length, 0);
  });

  it("validates the query length", async () => {
    const provider = mockProvider(async () => [CHURCHILL]);
    setGeocodeServiceForTests(new GeocodeService(provider, fast));
    await withApp(async (get) => {
      const r = await get("ab");
      assert.equal(r.status, 400);
      assert.equal(r.json.code, "GEOCODE_QUERY_INVALID");
      assert.equal((await get("x".repeat(201))).status, 400);
    });
    assert.equal(provider.calls.length, 0);
  });

  it("returns provider matches and serves repeats from the cache", async () => {
    const provider = mockProvider(async () => [CHURCHILL]);
    const service = new GeocodeService(provider, fast);
    setGeocodeServiceForTests(service);
    await withApp(async (get) => {
      const first = await get("Av. Winston Churchill 1099, Santo Domingo");
      assert.equal(first.status, 200);
      assert.deepEqual(first.json, { results: [CHURCHILL], cached: false, provider: "mock" });
      // Same address, different case/spacing/commas → cache.
      const again = await get("  av. winston churchill 1099  santo domingo ");
      assert.equal(again.status, 200);
      assert.equal(again.json.cached, true);
      assert.deepEqual(again.json.results, [CHURCHILL]);
    });
    assert.equal(provider.calls.length, 1);
    assert.equal(service.upstreamCalls, 1);
  });

  it("no matches is a 200 with an empty list (the UI asks for a manual pin)", async () => {
    setGeocodeServiceForTests(new GeocodeService(mockProvider(async () => []), fast));
    await withApp(async (get) => {
      const r = await get("Calle Inventada 999");
      assert.equal(r.status, 200);
      assert.deepEqual(r.json.results, []);
    });
  });

  it("provider failure → 502 in Spanish, and failures are not cached", async () => {
    let fail = true;
    const provider = mockProvider(async () => {
      if (fail) throw new GeocodeProviderError("upstream HTTP 503");
      return [CHURCHILL];
    });
    setGeocodeServiceForTests(new GeocodeService(provider, fast));
    await withApp(async (get) => {
      const r = await get("Av. Winston Churchill 1099");
      assert.equal(r.status, 502);
      assert.equal(r.json.code, "GEOCODE_UNAVAILABLE");
      assert.match(r.json.error, /Coloca el pin en el mapa/);
      fail = false;
      const ok = await get("Av. Winston Churchill 1099");
      assert.equal(ok.status, 200);
      assert.deepEqual(ok.json.results, [CHURCHILL]);
    });
    assert.equal(provider.calls.length, 2);
  });

  it("rate-limits each doctor separately (429 + Retry-After)", async () => {
    const provider = mockProvider(async () => [CHURCHILL]);
    setGeocodeServiceForTests(new GeocodeService(provider, fast));
    await withApp(async (get) => {
      for (let i = 0; i < GEOCODE_PER_USER_PER_MINUTE; i++) {
        assert.equal((await get(`Calle ${i} Santo Domingo`)).status, 200);
      }
      const limited = await get("Calle 99 Santo Domingo");
      assert.equal(limited.status, 429);
      assert.equal(limited.json.code, "GEOCODE_RATE_LIMITED");
      assert.ok(Number(limited.headers.get("retry-after")) >= 1);
      // Another doctor is unaffected.
      assert.equal((await get("Calle 99 Santo Domingo", tokenFor("doc-2"))).status, 200);
    });
  });

  it("global queue too long → 503 GEOCODE_BUSY", async () => {
    const service = new GeocodeService(mockProvider(async () => [CHURCHILL]), {
      minIntervalMs: 1000,
      maxQueueWaitMs: 0,
      sleep: async () => {},
    });
    setGeocodeServiceForTests(service);
    await withApp(async (get) => {
      assert.equal((await get("Calle Uno 1")).status, 200);
      const busy = await get("Calle Dos 2");
      assert.equal(busy.status, 503);
      assert.equal(busy.json.code, "GEOCODE_BUSY");
      assert.ok(busy.headers.get("retry-after"));
    });
  });
});

describe("GeocodeService throttle", () => {
  it("spaces upstream calls ≥ 1 s apart globally, even when concurrent", async () => {
    const clock = 10_000;
    const sleeps: number[] = [];
    const service = new GeocodeService(mockProvider(async () => [CHURCHILL]), {
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    // Three different addresses at the same instant: 1st goes now, then +1 s, +2 s.
    await Promise.all([service.geocode("Calle A"), service.geocode("Calle B"), service.geocode("Calle C")]);
    assert.deepEqual(sleeps, [1000, 2000]);
    assert.equal(service.upstreamCalls, 3);
  });

  it("a later call after the interval doesn't wait", async () => {
    let clock = 0;
    const sleeps: number[] = [];
    const service = new GeocodeService(mockProvider(async () => [CHURCHILL]), {
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    await service.geocode("Calle A");
    clock = 1500;
    await service.geocode("Calle B");
    clock = 1900;
    await service.geocode("Calle C");
    assert.deepEqual(sleeps, [600]);
  });

  it("rejects instead of queueing past maxQueueWaitMs", async () => {
    const clock = 0;
    const service = new GeocodeService(mockProvider(async () => [CHURCHILL]), {
      now: () => clock,
      maxQueueWaitMs: 1500,
      sleep: async () => {},
    });
    await service.geocode("A calle");
    await service.geocode("B calle"); // waits 1000
    await assert.rejects(service.geocode("C calle"), (e: unknown) => e instanceof GeocodeBusyError && e.retryAfterSeconds === 2);
  });

  it("identical concurrent queries share one upstream call; the cache expires", async () => {
    let clock = 0;
    const provider = mockProvider(async () => [CHURCHILL]);
    const service = new GeocodeService(provider, { now: () => clock, sleep: async () => {}, cacheTtlMs: 1000 });
    await Promise.all([service.geocode("Calle A"), service.geocode("calle  a")]);
    assert.equal(provider.calls.length, 1);
    assert.equal((await service.geocode("CALLE A")).cached, true);
    clock = 5000;
    assert.equal((await service.geocode("Calle A")).cached, false);
    assert.equal(provider.calls.length, 2);
    assert.equal(normalizeGeocodeQuery(" Av.  Churchill, 1099 "), "av. churchill 1099");
  });
});

describe("Nominatim provider", () => {
  it("asks for Dominican results in Spanish with an identifying User-Agent", async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const provider = createNominatimProvider({
      userAgent: "DoctoresRD/1.0 (+https://www.doctoresrd.com; ops@example.com)",
      email: "ops@example.com",
      fetchImpl: (async (url: string, init?: RequestInit) => {
        seen.push({ url: String(url), headers: init?.headers as Record<string, string> });
        return new Response(
          JSON.stringify([
            { lat: "18.4696189", lon: "-69.9394064", display_name: "Embajada de Canadá, 1099, Avenida Winston Churchill, Santo Domingo de Guzmán, República Dominicana" },
            { lat: "18.4696200", lon: "-69.9394070", display_name: "Duplicate spot" },
            { lat: "x", lon: "-69", display_name: "bad row" },
          ]),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }) as typeof fetch,
    });
    const results = await provider.search("Av. Winston Churchill 1099, Santo Domingo", { limit: 5 });
    assert.deepEqual(results, [
      { label: "Embajada de Canadá, 1099, Avenida Winston Churchill, Santo Domingo de Guzmán", lat: 18.4696189, lng: -69.9394064 },
    ]);
    const u = new URL(seen[0]!.url);
    assert.equal(u.origin + u.pathname, "https://nominatim.openstreetmap.org/search");
    assert.equal(u.searchParams.get("countrycodes"), "do");
    assert.equal(u.searchParams.get("accept-language"), "es");
    assert.equal(u.searchParams.get("format"), "jsonv2");
    assert.equal(u.searchParams.get("limit"), "5");
    assert.equal(u.searchParams.get("email"), "ops@example.com");
    assert.equal(u.searchParams.get("q"), "Av. Winston Churchill 1099, Santo Domingo");
    assert.match(seen[0]!.headers["User-Agent"]!, /^DoctoresRD\/1\.0 .*doctoresrd\.com/);
  });

  it("HTTP errors and network failures become GeocodeProviderError", async () => {
    const http = createNominatimProvider({ fetchImpl: (async () => new Response("slow down", { status: 429 })) as unknown as typeof fetch });
    await assert.rejects(http.search("Calle A", { limit: 5 }), GeocodeProviderError);
    const down = createNominatimProvider({
      fetchImpl: (async () => {
        throw new TypeError("fetch failed");
      }) as unknown as typeof fetch,
    });
    await assert.rejects(down.search("Calle A", { limit: 5 }), GeocodeProviderError);
  });
});

describe("provider selection (GEOCODER env)", () => {
  it("defaults to Nominatim; google needs GOOGLE_MAPS_API_KEY", async () => {
    assert.equal(createProviderFromEnv({}).name, "nominatim");
    assert.equal(createProviderFromEnv({ GEOCODER: "google" }).name, "nominatim");
    assert.equal(createProviderFromEnv({ GEOCODER: "bogus" }).name, "nominatim");
    let url = "";
    const google = createProviderFromEnv({ GEOCODER: "google", GOOGLE_MAPS_API_KEY: "k" }, (async (u: string) => {
      url = String(u);
      return new Response(
        JSON.stringify({
          status: "OK",
          results: [{ formatted_address: "Av. Winston Churchill 1099, Santo Domingo, República Dominicana", geometry: { location: { lat: 18.47, lng: -69.94 } } }],
        }),
        { status: 200 }
      );
    }) as typeof fetch);
    assert.equal(google.name, "google");
    assert.deepEqual(await google.search("Churchill 1099", { limit: 5 }), [
      { label: "Av. Winston Churchill 1099, Santo Domingo", lat: 18.47, lng: -69.94 },
    ]);
    const u = new URL(url);
    assert.equal(u.searchParams.get("components"), "country:DO");
    assert.equal(u.searchParams.get("language"), "es");
  });
});
