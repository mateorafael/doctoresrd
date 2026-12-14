/** Vercel functions (apps/web/api): doctor profile SSR + doctors sitemap, with fetch mocked. */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import doctorHandler from "../../api/doctor";
import sitemapHandler from "../../api/sitemap-doctores";

const SHELL = `<!doctype html><html lang="es-DO"><head><title>DoctoresRD</title><meta data-seo name="robots" content="noindex,follow"></head><body><div id="root"></div><script type="module" src="/assets/index.js"></script></body></html>`;
const PROFILE = {
  id: "ck123",
  name: "Dr. Juan Pérez",
  gender: "male",
  specialtyId: "spec-neurology",
  specialtyNameEs: "Neurología",
  ratingsAvg: 0,
  ratingsCount: 0,
  locations: [{ id: "l1", name: "Torre Médica", address: "Calle 1", city: "Santiago", lat: 19.45, lng: -70.69 }],
  languages: ["es"],
};

const realFetch = globalThis.fetch;
function mockFetch(routes: Record<string, () => Response>) {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    for (const [k, fn] of Object.entries(routes)) if (url.endsWith(k)) return fn();
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}
afterEach(() => {
  globalThis.fetch = realFetch;
});

async function call(handler: (req: never, res: never) => Promise<unknown>, url: string) {
  const out = { statusCode: 200, headers: {} as Record<string, string>, body: "" };
  const res = {
    get statusCode() {
      return out.statusCode;
    },
    set statusCode(v: number) {
      out.statusCode = v;
    },
    setHeader: (k: string, v: string) => (out.headers[k.toLowerCase()] = v),
    end: (b?: string) => (out.body = b ?? ""),
  };
  await handler({ url, headers: { host: "www.doctoresrd.com" } } as never, res as never);
  return out;
}

const json = (d: unknown, status = 200) => () => new Response(JSON.stringify(d), { status, headers: { "content-type": "application/json" } });
const html = (s: string) => () => new Response(s, { status: 200 });

describe("api/doctor", () => {
  it("serves the canonical profile with title, Physician JSON-LD and content", async () => {
    mockFetch({ "/app.html": html(SHELL), "/doctors/ck123": json(PROFILE) });
    const r = await call(doctorHandler, "/api/doctor?id=ck123&slug=dr-juan-perez");
    assert.equal(r.statusCode, 200);
    assert.match(r.body, /<title>Dr\. Juan Pérez – Neurólogo en Santiago \| DoctoresRD<\/title>/);
    assert.match(r.body, /rel="canonical" href="https:\/\/www\.doctoresrd\.com\/doctores\/ck123\/dr-juan-perez"/);
    assert.match(r.body, /content="index,follow/);
    assert.ok(!r.body.includes('content="noindex,follow"'));
    assert.match(r.body, /"@type":"Physician"/);
    assert.match(r.body, /<h1>Dr\. Juan Pérez<\/h1>/);
    assert.match(r.headers["cache-control"], /s-maxage=600/);
  });

  it("301-redirects legacy /doctors/:id and wrong slugs to the canonical URL", async () => {
    mockFetch({ "/app.html": html(SHELL), "/doctors/ck123": json(PROFILE) });
    const legacy = await call(doctorHandler, "/api/doctor?id=ck123&legacy=1");
    assert.equal(legacy.statusCode, 301);
    assert.equal(legacy.headers.location, "/doctores/ck123/dr-juan-perez");
    const wrong = await call(doctorHandler, "/api/doctor?id=ck123&slug=otro&ref=wa");
    assert.equal(wrong.statusCode, 301);
    assert.equal(wrong.headers.location, "/doctores/ck123/dr-juan-perez?ref=wa");
  });

  it("not public → 404 SPA shell with noindex (owner preview still works client-side)", async () => {
    mockFetch({ "/app.html": html(SHELL), "/doctors/hidden1": json({ error: "x" }, 404) });
    const r = await call(doctorHandler, "/api/doctor?id=hidden1&slug=x");
    assert.equal(r.statusCode, 404);
    assert.equal(r.headers["x-robots-tag"], "noindex,follow");
    assert.match(r.body, /<script type="module"[^>]*src="\/assets\/index[^"]*\.js"/);
  });

  it("API down → 503 with Retry-After (never a noindex 200)", async () => {
    mockFetch({ "/app.html": html(SHELL), "/doctors/ck123": json({}, 502) });
    const r = await call(doctorHandler, "/api/doctor?id=ck123&slug=dr-juan-perez");
    assert.equal(r.statusCode, 503);
    assert.equal(r.headers["retry-after"], "120");
  });

  it("rejects malformed ids", async () => {
    mockFetch({ "/app.html": html(SHELL) });
    const r = await call(doctorHandler, "/api/doctor?id=..%2Fadmin");
    assert.equal(r.statusCode, 404);
  });
});

describe("api/sitemap-doctores", () => {
  it("lists public doctors with canonical URLs", async () => {
    mockFetch({ "/doctors": json([PROFILE, { ...PROFILE, id: "ck9", name: "Dra. Ana Ruiz" }]) });
    const r = await call(sitemapHandler, "/api/sitemap-doctores");
    assert.equal(r.statusCode, 200);
    assert.match(r.headers["content-type"], /application\/xml/);
    assert.match(r.body, /<loc>https:\/\/www\.doctoresrd\.com\/doctores\/ck123\/dr-juan-perez<\/loc>/);
    assert.match(r.body, /<loc>https:\/\/www\.doctoresrd\.com\/doctores\/ck9\/dra-ana-ruiz<\/loc>/);
  });

  it("an empty list is still a valid sitemap", async () => {
    mockFetch({ "/doctors": json([]) });
    const r = await call(sitemapHandler, "/api/sitemap-doctores");
    assert.equal(r.statusCode, 200);
    assert.match(r.body, /<urlset[^>]*>\n\n<\/urlset>/);
  });
});

it("vercel.json specialty/city rewrites list exactly the real slugs (unknown → 404)", async () => {
  const { readFileSync } = await import("node:fs");
  const { SPECIALTIES_SEO } = await import("./specialties");
  const { CITIES_SEO } = await import("./cities");
  const v = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8"));
  const S = SPECIALTIES_SEO.map((s) => s.slug).join("|"), C = CITIES_SEO.map((c) => c.slug).join("|");
  const srcs = v.rewrites.map((r: { source: string }) => r.source);
  assert.ok(srcs.includes(`/especialidades/:slug(${S})`), "specialty slugs out of sync with SPECIALTIES_SEO");
  assert.ok(srcs.includes(`/especialidades/:slug(${S})/:city(${C})`), "city slugs out of sync with CITIES_SEO");
  assert.ok(srcs.includes("/especialidades/:path+"));
  const { CITY_GUIDES } = await import("./cityGuides");
  assert.ok(srcs.includes(`/medicos/:city(${Object.keys(CITY_GUIDES).join("|")})`), "city hub rewrite out of sync with CITY_GUIDES");
});
