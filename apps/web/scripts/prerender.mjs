#!/usr/bin/env node
/**
 * Build-time prerender of the public, indexable pages (runs after `vite build`).
 *
 *   node scripts/prerender.mjs [--outDir dist]
 *
 * 1. Builds src/entry-server.tsx for Node (Vite SSR build into .prerender-ssr/).
 * 2. Loads public doctors from the API (VITE_API_URL / SEO_API_URL) — best effort:
 *    when the API is unreachable the pages are still written, with an empty list.
 * 3. Renders /, /privacidad, /terminos, /especialidades, /especialidades/{slug} and
 *    /especialidades/{slug}/{city} to static HTML with title, meta, canonical,
 *    Open Graph and JSON-LD, plus the page data the client starts from.
 * 4. Writes app.html / 404.html (SPA shell, noindex) for every other route,
 *    sitemap.xml (index) and sitemap-pages.xml.
 *
 * Any render error fails the build, so a broken prerender never reaches production.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argOut = process.argv.indexOf("--outDir");
const outDir = resolve(webRoot, argOut > 0 ? process.argv[argOut + 1] : "dist");
const ssrDir = join(webRoot, ".prerender-ssr");
/** lastmod for pages regenerated on every build from live data (YYYY-MM-DD). */
const BUILD_DAY = new Date().toISOString().slice(0, 10);

const API_URL = (
  process.env.SEO_API_URL ||
  process.env.VITE_API_URL ||
  (process.env.VERCEL ? "https://api.doctoresrd.com" : "http://localhost:3001")
).replace(/\/+$/, "");

async function getJson(path, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(`${API_URL}${path}`, { signal: ctrl.signal, headers: { accept: "application/json" } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

async function main() {
  const t0 = Date.now();
  await build({
    root: webRoot,
    logLevel: "warn",
    build: {
      ssr: "src/entry-server.tsx",
      outDir: ssrDir,
      emptyOutDir: true,
      minify: false,
      rollupOptions: { output: { entryFileNames: "entry-server.mjs", format: "es" } },
    },
  });
  const ssr = await import(pathToFileURL(join(ssrDir, "entry-server.mjs")).href);
  const { render, injectHead, injectRoot, seoDataScript, SPECIALTIES_SEO, CITIES_SEO, CITY_GUIDES, cityRadiusKm, toSeoDoctor } = ssr;

  // ---- data (best effort)
  let apiOk = true;
  let allDoctors = [];
  try {
    const list = await getJson("/doctors");
    allDoctors = Array.isArray(list) ? list : [];
  } catch (e) {
    apiOk = false;
    console.warn(`[prerender] API ${API_URL} unreachable (${e.message}); rendering without doctors.`);
  }
  /** cityslug -> Map(id -> doctor) of public doctors with a consultorio in the city. */
  const byCity = new Map();
  for (const city of CITIES_SEO) {
    const found = new Map();
    if (apiOk) {
      for (const c of city.centers) {
        try {
          const list = await getJson(`/doctors?lat=${c.lat}&lng=${c.lng}&radiusKm=${cityRadiusKm(city)}`);
          for (const d of Array.isArray(list) ? list : []) found.set(d.id, d);
        } catch (e) {
          console.warn(`[prerender] city ${city.slug}: ${e.message}`);
        }
      }
    }
    byCity.set(city.slug, found);
  }

  // ---- template
  // Vite's index.html, or (when re-running on an already prerendered dist) the SPA shell:
  // injectHead() strips the shell's data-seo tags, and its #root is empty.
  let template = await readFile(join(outDir, "index.html"), "utf8");
  if (template.includes("data-seo")) template = await readFile(join(outDir, "app.html"), "utf8");
  if (!template.includes('<div id="root"></div>')) throw new Error("[prerender] template has no empty #root");
  const shell = injectHead(template, {
    title: "DoctoresRD",
    description: "DoctoresRD – citas médicas en línea en República Dominicana.",
    canonical: "",
    robots: "noindex,follow",
  });
  await writeFile(join(outDir, "app.html"), shell);
  await writeFile(join(outDir, "404.html"), shell);

  const pages = [];
  const sitemap = [];
  // lastmod is explicit: undefined means "unknown" and is omitted from the sitemap.
  const addPage = (path, data, priority, changefreq, lastmod) =>
    pages.push({ path, data, priority, changefreq, lastmod });

  // Real lastmod: newest DB update among the doctors a page lists (omitted when unknown).
  const lastUpdate = (list) => {
    const ts = list.map((d) => Date.parse(d.updatedAt ?? "")).filter((n) => !Number.isNaN(n));
    return ts.length ? new Date(Math.max(...ts)).toISOString().slice(0, 10) : undefined;
  };
  const siteLastmod = lastUpdate(allDoctors);
  // Real date of the last edit of the city guides (copy lives in src/seo/cityGuides.ts); never a made-up date.
  const maxDay = (...days) => days.filter(Boolean).sort().pop();
  const guideDay = maxDay(...Object.values(CITY_GUIDES).map((g) => g.updated));
  const featuredSlugs = new Set(Object.values(CITY_GUIDES).flatMap((g) => g.featured));
  addPage("/", undefined, 1.0, "daily", siteLastmod);
  addPage("/especialidades", undefined, 0.9, "weekly", maxDay(siteLastmod, guideDay));
  // City hubs (/medicos/{city}): unique local guide + live list of the city's doctors.
  for (const g of Object.values(CITY_GUIDES)) {
    const inCity = [...byCity.get(g.citySlug).values()];
    addPage(g.hubPath, { doctors: inCity.map(toSeoDoctor) }, 0.8, "weekly", maxDay(lastUpdate(inCity), g.updated));
  }
  // LEGAL_VERSION ("1.5") is not a date, so no lastmod is sent for these pages.
  addPage("/privacidad", undefined, 0.2, "yearly", undefined);
  addPage("/terminos", undefined, 0.2, "yearly", undefined);
  addPage("/precios", undefined, 0.5, "monthly", siteLastmod);
  addPage("/contacto", undefined, 0.3, "yearly", siteLastmod);
  for (const p of ["/terminos-pagos", "/reembolsos", "/seguridad-pagos", "/entrega"]) addPage(p, undefined, 0.2, "yearly", "2026-10-31");
  if (ssr.INSTITUCIONES_ON) {
    addPage("/clinicas", undefined, 0.7, "weekly", siteLastmod);
    for (const city of CITIES_SEO) {
      addPage(`/clinicas/${city.slug}`, undefined, 0.6, "weekly", siteLastmod);
      addPage(`/hospitales/${city.slug}`, undefined, 0.6, "weekly", siteLastmod);
    }
  }
  for (const s of SPECIALTIES_SEO) {
    const doctors = allDoctors.filter((d) => d.specialtyId === s.id).map(toSeoDoctor);
    const specRaw = allDoctors.filter((d) => d.specialtyId === s.id);
    addPage(`/especialidades/${s.slug}`, { doctors }, 0.8, "daily", maxDay(lastUpdate(specRaw) ?? siteLastmod, featuredSlugs.has(s.slug) ? guideDay : undefined));
    for (const city of CITIES_SEO) {
      const cityRaw = [...byCity.get(city.slug).values()].filter((d) => d.specialtyId === s.id);
      const inCity = cityRaw.map(toSeoDoctor);
      const guide = CITY_GUIDES[city.slug];
      const guided = guide?.featured.includes(s.slug) ? guide.updated : undefined;
      addPage(`/especialidades/${s.slug}/${city.slug}`, { doctors: inCity }, guided ? 0.7 : 0.6, "daily", maxDay(lastUpdate(cityRaw) ?? siteLastmod, guided));
    }
  }

  let indexed = 0;
  let noindexed = 0;
  for (const p of pages) {
    const { html, state } = render(p.path, p.data);
    if (!state.meta) throw new Error(`[prerender] ${p.path} did not set SEO metadata (useSeo)`);
    if (!html.includes("<h1")) throw new Error(`[prerender] ${p.path} has no <h1>`);
    let doc = injectRoot(injectHead(template, state.meta), html);
    if (p.data !== undefined) {
      doc = doc.replace('<div id="root">', `${seoDataScript(p.path, p.data)}\n    <div id="root">`);
    }
    const file = p.path === "/" ? join(outDir, "index.html") : join(outDir, p.path.slice(1), "index.html");
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, doc);
    const isIndexable = !String(state.meta.robots ?? "").includes("noindex");
    if (isIndexable) {
      indexed++;
      sitemap.push({ path: p.path, priority: p.priority, changefreq: p.changefreq, lastmod: p.lastmod });
    } else noindexed++;
  }

  const { sitemapXml, sitemapIndexXml } = ssr;
  await writeFile(join(outDir, "sitemap-pages.xml"), sitemapXml(sitemap));
  await writeFile(
    join(outDir, "sitemap.xml"),
    sitemapIndexXml(["/sitemap-pages.xml", "/sitemap-doctores.xml"], BUILD_DAY)
  );
  await rm(ssrDir, { recursive: true, force: true });
  console.log(
    `[prerender] ${pages.length} pages (${indexed} indexable, ${noindexed} noindex) in ${outDir} · ` +
      `${allDoctors.length} public doctors from ${apiOk ? API_URL : "(API unreachable)"} · ${Date.now() - t0} ms`
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
