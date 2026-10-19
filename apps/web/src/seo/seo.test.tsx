import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SPECIALTY_CATALOG } from "../../../../packages/shared/src/specialtiesCatalog";
import { render } from "../entry-server";
import { CITIES_SEO, cityRadiusKm, pointInCity } from "./cities";
import {
  doctorMeta,
  homeMeta,
  physicianLd,
  specialtyFaqs,
  specialtyMeta,
  type SeoDoctorProfile,
} from "./content";
import { renderDoctorHtml } from "./doctorHtml";
import { headTags, injectHead, injectRoot, jsonForScript, renderHeadHtml, seoDataScript } from "./meta";
import { doctorPath, slugify } from "./site";
import { sitemapIndexXml, sitemapXml } from "./sitemap";
import { SPECIALTIES_SEO, SPECIALTY_BY_SLUG } from "./specialties";

const TEMPLATE = `<!doctype html>
<html lang="es-DO">
  <head>
    <meta charset="UTF-8" />
    <title>DoctoresRD</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/assets/index.js"></script>
  </body>
</html>`;

const DOCTOR: SeoDoctorProfile = {
  id: "doc-1",
  name: "Dra. María Fernández",
  gender: "female",
  specialtyId: "spec-cardiology",
  specialtyNameEs: "Cardiología",
  subspecialtyNameEs: "Cardiología intervencionista",
  locationLabel: "Clínica del Corazón · Santo Domingo",
  ratingsAvg: 4.6,
  ratingsCount: 12,
  bio: "Cardióloga con 15 años de experiencia </script><b>",
  languages: ["es", "en"],
  locations: [
    { name: "Clínica del Corazón", address: "Av. Winston Churchill 1099", city: "Santo Domingo", lat: 18.4725, lng: -69.9392, phone: "+1-809-555-0101" },
  ],
};

/** All JSON-LD blocks of an HTML document, parsed (throws on invalid JSON). */
function jsonLdBlocks(html: string): Record<string, unknown>[] {
  return [...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].map((m) =>
    JSON.parse(m[1])
  );
}

describe("specialty SEO catalog", () => {
  it("covers every specialty of the shared catalog exactly once", () => {
    const ids = SPECIALTIES_SEO.map((s) => s.id).sort();
    assert.deepEqual(ids, SPECIALTY_CATALOG.map((s) => s.id).sort());
    assert.equal(new Set(SPECIALTIES_SEO.map((s) => s.slug)).size, SPECIALTIES_SEO.length);
  });

  it("uses clean ASCII slugs and the catalog's Spanish names", () => {
    for (const s of SPECIALTIES_SEO) {
      assert.match(s.slug, /^[a-z0-9]+(-[a-z0-9]+)*$/);
      assert.equal(s.name, SPECIALTY_CATALOG.find((c) => c.id === s.id)!.nameEs);
      assert.ok(s.treats.length >= 4 && s.whenToSee.length >= 3 && s.aka.length >= 2, s.slug);
      assert.ok(s.summary.length > 80, s.slug);
    }
  });

  it("has unique titles and descriptions within search-result limits", () => {
    const titles = new Set<string>();
    const descs = new Set<string>();
    for (const s of SPECIALTIES_SEO) {
      for (const city of [undefined, ...CITIES_SEO]) {
        const m = specialtyMeta({ spec: s, city, doctors: [] });
        assert.ok(!titles.has(m.title), `duplicate title ${m.title}`);
        titles.add(m.title);
        descs.add(m.description);
        assert.ok(m.description.length <= 160, `${m.title}: description ${m.description.length} chars`);
      }
    }
    assert.equal(descs.size, titles.size);
  });

  it("indexes country pages always and city pages only when they list doctors", () => {
    const neuro = SPECIALTY_BY_SLUG.neurologia;
    const sd = CITIES_SEO[0];
    assert.match(specialtyMeta({ spec: neuro, doctors: [] }).robots!, /^index/);
    assert.match(specialtyMeta({ spec: neuro, city: sd, doctors: [] }).robots!, /^noindex/);
    assert.match(
      specialtyMeta({ spec: neuro, city: sd, doctors: [{ id: "d", name: "Dr. X", specialtyId: neuro.id }] }).robots!,
      /^index/
    );
  });

  it("FAQ answers mention the specialty and the 9-1-1 safety note", () => {
    const faqs = specialtyFaqs(SPECIALTY_BY_SLUG.pediatria);
    assert.equal(faqs.length, 5);
    assert.ok(faqs.some((f) => /9-1-1/.test(f.a)));
    assert.ok(faqs.every((f) => f.q.includes("pediatra")));
  });
});

describe("cities", () => {
  it("matches consultorios by distance to the city center(s)", () => {
    const sd = CITIES_SEO.find((c) => c.slug === "santo-domingo")!;
    const pc = CITIES_SEO.find((c) => c.slug === "punta-cana-higuey")!;
    assert.ok(pointInCity(sd, { lat: 18.4725, lng: -69.9392 }));
    assert.ok(!pointInCity(sd, { lat: 19.4517, lng: -70.697 }));
    assert.ok(pointInCity(pc, { lat: 18.58, lng: -68.4 })); // Bávaro
    assert.ok(!pointInCity(sd, {}));
    assert.equal(cityRadiusKm(sd), sd.radiusKm); // km straight through, no mile conversion
  });
});

describe("head rendering", () => {
  it("escapes attributes and keeps JSON-LD from closing the script tag", () => {
    const html = renderHeadHtml({ title: 'A "quoted" <title>', description: "x & y", canonical: "/x", jsonLd: [{ a: "</script><b>" }] });
    assert.match(html, /<title>A &quot;quoted&quot; &lt;title&gt;<\/title>/);
    assert.match(html, /content="x &amp; y"/);
    assert.ok(!html.includes("</script><b>"));
    assert.equal(jsonForScript({ a: "</script>" }), '{"a":"\\u003c/script\\u003e"}');
  });

  it("injectHead replaces the template title and previous SEO tags", () => {
    const once = injectHead(TEMPLATE, homeMeta());
    const twice = injectHead(once, { title: "Otra", description: "d", canonical: "/otra" });
    assert.equal((twice.match(/<title>/g) ?? []).length, 1);
    assert.equal((twice.match(/rel="canonical"/g) ?? []).length, 1);
    assert.match(twice, /<title>Otra<\/title>/);
    assert.ok(!twice.includes("WebSite"));
  });

  it("canonical pages declare hreflang es-DO and x-default (same URL)", () => {
    const tags = headTags({ title: "T", description: "d", canonical: "/especialidades" });
    const alt = tags.filter((t) => t.tag === "link" && t.attrs.rel === "alternate");
    assert.deepEqual(
      alt.map((t) => (t.tag === "link" ? [t.attrs.hreflang, t.attrs.href] : [])),
      [
        ["es-DO", "https://www.doctoresrd.com/especialidades"],
        ["x-default", "https://www.doctoresrd.com/especialidades"],
      ]
    );
  });

  it("several consultorios are listed as MedicalClinic locations", () => {
    const loc = DOCTOR.locations![0];
    const ld = physicianLd({ ...DOCTOR, locations: [loc, { ...loc, name: "Otro consultorio" }] });
    const locs = ld.location as Record<string, unknown>[];
    assert.equal(locs.length, 2);
    assert.ok(locs.every((l) => l["@type"] === "MedicalClinic"));
  });

  it("the SPA shell has no canonical and is noindex", () => {
    const tags = headTags({ title: "DoctoresRD", description: "d", canonical: "", robots: "noindex,follow" });
    assert.ok(!tags.some((t) => t.tag === "link"));
    assert.ok(tags.some((t) => t.tag === "meta" && t.attrs.name === "robots" && t.attrs.content === "noindex,follow"));
  });
});

describe("doctor profile SEO", () => {
  it("builds clean /doctores/{id}/{slug} URLs", () => {
    assert.equal(slugify("Dra. María Ñúñez-Pérez"), "dra-maria-nunez-perez");
    assert.equal(doctorPath(DOCTOR), "/doctores/doc-1/dra-maria-fernandez");
  });

  it("title, description and Physician JSON-LD", () => {
    const m = doctorMeta(DOCTOR);
    assert.equal(m.title, "Dra. María Fernández – Cardióloga en Santo Domingo | DoctoresRD");
    assert.ok(m.description.length <= 160);
    const ld = physicianLd(DOCTOR);
    assert.equal(ld["@type"], "Physician");
    assert.equal(ld.medicalSpecialty, "https://schema.org/Cardiovascular");
    assert.deepEqual((ld.address as Record<string, unknown>).addressCountry, "DO");
    assert.deepEqual(ld.geo, { "@type": "GeoCoordinates", latitude: 18.4725, longitude: -69.9392 });
    assert.equal((ld.areaServed as Record<string, unknown>).identifier, "DO");
    assert.deepEqual(ld.aggregateRating, { "@type": "AggregateRating", ratingValue: 4.6, ratingCount: 12, bestRating: 5, worstRating: 1 });
  });

  it("no aggregateRating without real star ratings", () => {
    assert.equal(physicianLd({ ...DOCTOR, ratingsCount: 0, ratingsAvg: 0 }).aggregateRating, undefined);
    assert.equal(physicianLd({ ...DOCTOR, ratingsCount: 6, ratingsAvg: 0 }).aggregateRating, undefined);
  });

  it("no-JS profile HTML is escaped and links to booking and the specialty", () => {
    const html = renderDoctorHtml(DOCTOR);
    assert.match(html, /<h1>Dra\. María Fernández<\/h1>/);
    assert.ok(!html.includes("</script><b>"));
    assert.match(html, /href="\/doctors\/doc-1\/book"/);
    assert.match(html, /href="\/especialidades\/cardiologia"/);
  });
});

describe("sitemaps", () => {
  it("are well-formed XML with absolute https URLs", () => {
    const xml = sitemapXml([{ path: "/especialidades/neurologia", priority: 0.8, changefreq: "daily" }, { path: "/a&b" }]);
    assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9">/);
    assert.match(xml, /<loc>https:\/\/www\.doctoresrd\.com\/especialidades\/neurologia<\/loc><changefreq>daily<\/changefreq><priority>0\.8<\/priority>/);
    assert.match(xml, /a&amp;b/);
    const idx = sitemapIndexXml(["/sitemap-pages.xml", "/sitemap-doctores.xml"], "2026-10-09");
    assert.equal((idx.match(/<sitemap>/g) ?? []).length, 2);
  });
});

describe("prerender (server entry)", () => {
  it("home: only the search card (no visible SEO block), Organization + WebSite SearchAction", () => {
    const { html, state } = render("/");
    assert.ok(state.meta);
    // No specialty/city link lists, intro copy or FAQ below the search box.
    assert.doesNotMatch(html, /href="\/especialidades\/[a-z-]+/);
    assert.doesNotMatch(html, /Busca doctor en República Dominicana y agenda/);
    assert.doesNotMatch(html, /Preguntas frecuentes|Cómo funciona|Médicos por ciudad|Especialidades más buscadas/);
    assert.doesNotMatch(html, /seo-home/);
    // A single discreet footer link keeps the landing pages one click away.
    assert.equal((html.match(/href="\/especialidades"/g) ?? []).length, 1);
    const doc = injectHead(TEMPLATE, state.meta!);
    const types = jsonLdBlocks(doc).map((b) => b["@type"]);
    assert.deepEqual(types, ["Organization", "WebSite"]);
    const site = jsonLdBlocks(doc)[1] as { potentialAction: { target: { urlTemplate: string } } };
    assert.equal(site.potentialAction.target.urlTemplate, "https://www.doctoresrd.com/?q={search_term_string}");
  });

  it("specialty page: H1, doctors, FAQ, breadcrumbs and valid JSON-LD", () => {
    const data = { doctors: [DOCTOR] };
    const { html, state } = render("/especialidades/cardiologia", data);
    assert.match(html, /<h1>Cardiólogos en República Dominicana<\/h1>/);
    assert.match(html, /href="\/doctores\/doc-1\/dra-maria-fernandez"/);
    assert.match(html, /¿Cuándo debo ir al cardiólogo\?/);
    const doc = injectRoot(injectHead(TEMPLATE, state.meta!), html);
    const types = jsonLdBlocks(doc).map((b) => b["@type"]);
    assert.deepEqual(types, ["MedicalWebPage", "BreadcrumbList", "FAQPage", "ItemList"]);
    assert.match(doc, /<link data-seo rel="canonical" href="https:\/\/www\.doctoresrd\.com\/especialidades\/cardiologia">/);
    assert.ok(seoDataScript("/x", data).startsWith('<script type="application/json" id="seo-data">'));
  });

  it("specialty x city page without doctors: useful empty state, noindex", () => {
    const { html, state } = render("/especialidades/pediatria/santiago", { doctors: [] });
    assert.match(html, /<h1>Pediatras en Santiago de los Caballeros<\/h1>/);
    assert.match(html, /data-testid="seo-empty"/);
    assert.match(html, /médico de niños/);
    assert.equal(state.meta!.robots, "noindex,follow");
  });

  it("every specialty and city page renders with an H1 and metadata", () => {
    let n = 0;
    for (const s of SPECIALTIES_SEO) {
      for (const c of [undefined, ...CITIES_SEO]) {
        const path = c ? `/especialidades/${s.slug}/${c.slug}` : `/especialidades/${s.slug}`;
        const { html, state } = render(path, { doctors: [] });
        assert.ok(html.includes("<h1>"), path);
        assert.equal(state.meta?.canonical, path);
        n++;
      }
    }
    assert.equal(n, SPECIALTIES_SEO.length * (CITIES_SEO.length + 1));
  });
});
