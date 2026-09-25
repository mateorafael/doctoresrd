import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../i18n/context";
import { newEducationRow } from "../utils/educationDraft";
import { EducationEditor } from "./EducationEditor";
import { EducationList } from "./EducationList";

function decode(s: string): string {
  return s.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
}

describe("public Formación card", () => {
  const education = [
    { institution: "Universidad Autónoma de Santo Domingo (UASD)", title: "Doctora en Medicina", startYear: 2000, endYear: 2006 },
    { institution: "Hospital Mount Sinai, Nueva York", title: "Fellowship en Cardiología" },
    { institution: "Hospital Salvador B. Gautier", startYear: 2012 },
  ];

  it("lists entries in saved order: institution bold, title below, years when present", () => {
    const html = decode(renderToStaticMarkup(createElement(EducationList, { education, lang: "es" })));
    const items = html.match(/<li>.*?<\/li>/g) ?? [];
    assert.equal(items.length, 3);
    assert.match(
      items[0],
      /<strong class="li-edu-institution">Universidad Autónoma de Santo Domingo \(UASD\)<\/strong><span class="li-edu-title">Doctora en Medicina<\/span><span class="li-edu-years muted small">2000 – 2006<\/span>/
    );
    assert.match(items[1], /<strong class="li-edu-institution">Hospital Mount Sinai, Nueva York<\/strong><span class="li-edu-title">Fellowship en Cardiología<\/span><\/div>/);
    assert.doesNotMatch(items[1], /li-edu-years/);
    assert.match(items[2], /Hospital Salvador B\. Gautier<\/strong><span class="li-edu-years muted small">Desde 2012<\/span>/);
    const en = renderToStaticMarkup(createElement(EducationList, { education, lang: "en" }));
    assert.match(en, /Since 2012/);
  });

  it("renders nothing when there is no education (the section is hidden)", () => {
    assert.equal(renderToStaticMarkup(createElement(EducationList, { education: [], lang: "es" })), "");
    assert.equal(renderToStaticMarkup(createElement(EducationList, { education: undefined, lang: "es" })), "");
  });

  it("still shows legacy string entries", () => {
    const html = renderToStaticMarkup(createElement(EducationList, { education: ["MD UASD"], lang: "es" }));
    assert.match(html, /<strong class="li-edu-institution">MD UASD<\/strong>/);
  });
});

describe("Doctor Area Formación editor", () => {
  it("shows one row per entry with institution + title inputs, reorder/remove buttons and + Agregar institución", () => {
    const rows = [
      newEducationRow({ institution: "UASD", title: "Doctor en Medicina", startYear: "2000" }),
      newEducationRow({ institution: "Hospital Robert Reid Cabral" }),
    ];
    const html = decode(
      renderToStaticMarkup(
        createElement(I18nProvider, null, createElement(EducationEditor, { rows, onChange: () => undefined, errorRow: 1 }))
      )
    );
    assert.match(html, /<legend>Formación<\/legend>/);
    assert.equal((html.match(/class="edu-row(?: edu-row--invalid)?"/g) ?? []).length, 2);
    assert.match(html, /Universidad u hospital<input id="[^"]+-institution" maxLength="120" placeholder="[^"]*" value="UASD"/);
    assert.match(html, /Título o especialidad<input maxLength="120" placeholder="[^"]*" value="Doctor en Medicina"/);
    assert.match(html, /value="Hospital Robert Reid Cabral"/);
    assert.match(html, /aria-label="Quitar institución 1"/);
    assert.match(html, /aria-label="Quitar institución 2"/);
    // First row can't move up, last row can't move down.
    assert.match(html, /disabled="" aria-label="Subir institución 1"/);
    assert.match(html, /disabled="" aria-label="Bajar institución 2"/);
    assert.match(html, /class="edu-row edu-row--invalid"/);
    assert.match(html, /<span aria-hidden="true">\+<\/span> Agregar institución<\/button>/);
  });
});
