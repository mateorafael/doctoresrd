#!/usr/bin/env node
/**
 * Post-build step for the demo copy (demo.doctoresrd.com). No-op unless
 * VITE_DEMO_MODE is on, so the production build is untouched.
 *
 *  - robots.txt: Disallow everything, no Sitemap line
 *  - removes sitemap.xml / sitemap-pages.xml
 *  - adds <meta name="robots" content="noindex, nofollow, noarchive"> to every html file
 *  - rewrites the production origin (canonical, og:url, JSON-LD…) to SITE_URL
 *
 * Headers (X-Robots-Tag, CSP connect-src) come from the host-conditional rules in
 * vercel.json, so the same file serves production and the demo.
 */
import { readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const on = ["1", "true", "on", "yes"].includes(String(process.env.VITE_DEMO_MODE ?? "").trim().toLowerCase());
if (!on) process.exit(0);

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argOut = process.argv.indexOf("--outDir");
const outDir = resolve(webRoot, argOut > 0 ? process.argv[argOut + 1] : "dist");
const SITE = (process.env.SITE_URL || "https://demo.doctoresrd.com").replace(/\/+$/, "");
const PROD = "https://www.doctoresrd.com";
const META = '<meta name="robots" content="noindex, nofollow, noarchive">';

async function* walk(dir) {
  for (const name of await readdir(dir)) {
    const p = join(dir, name);
    if ((await stat(p)).isDirectory()) yield* walk(p);
    else yield p;
  }
}

let html = 0;
let rewritten = 0;
for await (const f of walk(outDir)) {
  if (/\.(html|xml|json|js|txt|webmanifest)$/.test(f) && !/\/desktop\//.test(f)) {
    const src = await readFile(f, "utf8");
    let out = src.split(PROD).join(SITE);
    if (f.endsWith(".html")) {
      html++;
      out = out.replace(/<meta[^>]+name=["']robots["'][^>]*>/gi, "");
      out = out.includes("</head>") ? out.replace("</head>", `${META}</head>`) : META + out;
    }
    if (out !== src) {
      await writeFile(f, out);
      rewritten++;
    }
  }
}
await writeFile(join(outDir, "robots.txt"), "# DoctoresRD demo: never indexed.\nUser-agent: *\nDisallow: /\n");
for (const n of ["sitemap.xml", "sitemap-pages.xml"]) await rm(join(outDir, n), { force: true });
console.log(`[demoize] ${html} html files marked noindex, ${rewritten} files rewritten to ${SITE}, robots.txt = Disallow all`);
