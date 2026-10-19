import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const webRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const html = readFileSync(join(webRoot, "index.html"), "utf8");
const pub = (p: string) => join(webRoot, "public", p.replace(/^\//, ""));

test("index.html links the SVG favicon plus ICO/PNG/Apple/manifest fallbacks", () => {
  for (const href of [
    "/favicon.svg",
    "/favicon.ico",
    "/favicon-32x32.png",
    "/favicon-16x16.png",
    "/apple-touch-icon.png",
    "/site.webmanifest",
  ]) {
    assert.ok(html.includes(`href="${href}"`), `missing link to ${href}`);
    assert.ok(existsSync(pub(href)), `public${href} does not exist`);
  }
  assert.match(html, /rel="icon" type="image\/svg\+xml" href="\/favicon.svg"/);
});

test("favicon.svg is the orange rounded square with a white cross", () => {
  const svg = readFileSync(pub("favicon.svg"), "utf8");
  assert.match(svg, /fill="#2563eb"/i);
  assert.match(svg, /rx="120"/);
  assert.match(svg, /fill="#fff"/);
});

test("web manifest names the app and references existing icons", () => {
  const m = JSON.parse(readFileSync(pub("site.webmanifest"), "utf8"));
  assert.equal(m.name, "DoctoresRD");
  assert.equal(m.theme_color.toUpperCase(), "#2563EB");
  for (const icon of m.icons) assert.ok(existsSync(pub(icon.src)), `missing ${icon.src}`);
});
