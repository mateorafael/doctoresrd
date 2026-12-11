import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { readDemoMode } from "./demoMode";

type Rule = { source: string; has?: unknown[]; missing?: unknown[]; headers: { key: string; value: string }[] };
const cfg = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8")) as { headers: Rule[]; rewrites: { source: string; has?: unknown[]; destination: string }[] };

describe("demo mode flag", () => {
  it("is off unless explicitly on", () => {
    assert.equal(readDemoMode(undefined), false);
    assert.equal(readDemoMode(""), false);
    assert.equal(readDemoMode("0"), false);
    assert.equal(readDemoMode("1"), true);
    assert.equal(readDemoMode("true"), true);
  });
});

describe("vercel.json: production unchanged, demo host isolated", () => {
  const demoRules = cfg.headers.filter((r) => r.has);
  const prodRules = cfg.headers.filter((r) => !r.has);
  it("production CSP connects to the API and Cloudflare analytics, and is excluded from the demo host", () => {
    const prodCsp = prodRules.filter((r) => r.headers.some((h) => h.key === "Content-Security-Policy"));
    assert.equal(prodCsp.length, 1);
    assert.ok(prodCsp[0].missing?.length, "prod CSP rule must be skipped on the demo host");
    const v = prodCsp[0].headers.find((h) => h.key === "Content-Security-Policy")!.value;
    assert.match(v, /script-src 'self' https:\/\/static\.cloudflareinsights\.com;/);
    assert.match(v, /connect-src 'self' https:\/\/api\.doctoresrd\.com https:\/\/cloudflareinsights\.com;/);
    assert.doesNotMatch(v, /demo/);
  });
  it("the demo host gets a CSP for demo-api only and X-Robots-Tag noindex", () => {
    assert.equal(demoRules.length, 1);
    const h = Object.fromEntries(demoRules[0].headers.map((x) => [x.key, x.value]));
    assert.match(h["Content-Security-Policy"], /script-src 'self' https:\/\/static\.cloudflareinsights\.com;/);
    assert.match(h["Content-Security-Policy"], /connect-src 'self' https:\/\/demo-api\.doctoresrd\.com https:\/\/cloudflareinsights\.com;/);
    assert.doesNotMatch(h["Content-Security-Policy"], /https:\/\/api\.doctoresrd\.com/);
    assert.match(h["X-Robots-Tag"], /noindex/);
  });
  it("the demo host has no sitemaps", () => {
    for (const s of ["/sitemap.xml", "/sitemap-pages.xml", "/sitemap-doctores.xml"]) {
      const r = cfg.rewrites.find((x) => x.source === s && x.has);
      assert.equal(r?.destination, "/api/not-found", s);
    }
    // demo rewrites come before the generic ones
    assert.ok(cfg.rewrites.findIndex((x) => x.source === "/sitemap-doctores.xml" && x.has) < cfg.rewrites.findIndex((x) => x.source === "/sitemap-doctores.xml" && !x.has));
  });
});

describe("scripts/demoize.mjs", () => {
  const script = new URL("../../scripts/demoize.mjs", import.meta.url).pathname;
  function fixture() {
    const dir = mkdtempSync(join(tmpdir(), "demoize-"));
    mkdirSync(join(dir, "doctores", "x"), { recursive: true });
    writeFileSync(join(dir, "index.html"), '<html><head><meta name="robots" content="index,follow"><link rel="canonical" href="https://www.doctoresrd.com/"></head></html>');
    writeFileSync(join(dir, "doctores", "x", "index.html"), "<html><head></head></html>");
    writeFileSync(join(dir, "robots.txt"), "User-agent: *\nAllow: /\nSitemap: https://www.doctoresrd.com/sitemap.xml\n");
    writeFileSync(join(dir, "sitemap.xml"), "<x/>");
    writeFileSync(join(dir, "sitemap-pages.xml"), "<x/>");
    return dir;
  }
  it("does nothing when VITE_DEMO_MODE is off", () => {
    const dir = fixture();
    execFileSync("node", [script, "--outDir", dir], { env: { ...process.env, VITE_DEMO_MODE: "" } });
    assert.match(readFileSync(join(dir, "robots.txt"), "utf8"), /Allow: \//);
    assert.ok(existsSync(join(dir, "sitemap.xml")));
  });
  it("marks everything noindex and drops sitemaps when on", () => {
    const dir = fixture();
    execFileSync("node", [script, "--outDir", dir], { env: { ...process.env, VITE_DEMO_MODE: "1", SITE_URL: "https://demo.doctoresrd.com" } });
    assert.equal(readFileSync(join(dir, "robots.txt"), "utf8").includes("Disallow: /"), true);
    assert.equal(readFileSync(join(dir, "robots.txt"), "utf8").includes("Sitemap"), false);
    assert.equal(existsSync(join(dir, "sitemap.xml")), false);
    assert.equal(existsSync(join(dir, "sitemap-pages.xml")), false);
    for (const f of ["index.html", "doctores/x/index.html"]) {
      const h = readFileSync(join(dir, f), "utf8");
      assert.match(h, /name="robots" content="noindex, nofollow, noarchive"/);
      assert.doesNotMatch(h, /www\.doctoresrd\.com/);
      assert.doesNotMatch(h, /index,follow/);
    }
    assert.match(readFileSync(join(dir, "index.html"), "utf8"), /https:\/\/demo\.doctoresrd\.com\//);
  });
});
