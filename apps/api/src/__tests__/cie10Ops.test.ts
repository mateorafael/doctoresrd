/**
 * OMS/OPS CIE-10 loader: parsing of the OPS online-tool pages (synthetic pages in the same markup),
 * validation, the short built-in fallback and the runtime fetch (mocked: no network in tests).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PAHO_BASE_URL, PAHO_CHAPTERS, ensureCie10, fetchOpsCie10, parseChapterHtml, validateRows } from "../clinicalCodes/paho";
import { cie10Size, isCie10Loaded, resolveCode, setCie10List, suggestCodes } from "../clinicalCodes/search";

const p = (cls: string, inner: string) => `<p class=${cls}>\n<span style='x'>${inner}</span><o:p></o:p></p>\n`;
const PAGE =
  p("tx", "B99 Otras enfermedades infecciosas") + // table of contents: ignored
  p("c", `<a name="a00">A00</a>&nbsp;&nbsp; Cólera`) +
  p("d", "A00.0<span style='mso-tab-count:1'>   </span>Cólera debido a <i>Vibrio cholerae</i> O1") +
  p("e", "Cólera clásico") +
  p("d", "A00.9&nbsp;&nbsp;Cólera, no especificado") +
  p("cp2space", `<a name="k07">k07</a> Hipo`) + // category without subdivisions, lowercase code, class varies
  p("c", "A17\u0086 Tuberculosis del sistema nervioso") +
  p("d", "A17.0\u0086 Meningitis tuberculosa (G01*)") + // dagger code (C1 control char from the symbol font)
  p("c", "G01* Meningitis en enfermedades bacterianas clasificadas en otra parte") + // asterisk code: dropped
  p("d", "G01.0* algo") +
  p("boldtext4", ".0 Con coma") +
  p("e", ".9\u0086 Sin mención de complicación") +
  p("c", "E11 Diabetes mel</span><span>litus no insulinodependiente") +
  p("e", "[Para el cuarto carácter ver las subdivisiones antes de E10]") +
  p("c", "I10 Hipertensión esencial (primaria)") +
  p("c", "J00 Rinofaringitis aguda [resfriado común]") +
  p("c", "B99 Otras enfermedades infecciosas");

describe("parseChapterHtml", () => {
  const rows = parseChapterHtml(PAGE);
  const d = new Map(rows);
  it("keeps leaf codes only: 4-character subcategories and 3-character categories without subdivisions", () => {
    assert.equal(d.get("A000"), "Cólera debido a Vibrio cholerae O1");
    assert.equal(d.get("A009"), "Cólera, no especificado");
    assert.ok(!d.has("A00"), "a category with subdivisions is not a leaf");
    assert.equal(d.get("K07"), "Hipo");
    assert.equal(d.get("I10"), "Hipertensión esencial (primaria)");
    assert.equal(d.get("B99"), "Otras enfermedades infecciosas");
    for (const [c] of rows) assert.match(c, /^[A-Z]\d\d\d?$/);
  });
  it("dagger codes are kept without the cross-reference; asterisk (manifestation) codes are dropped", () => {
    assert.equal(d.get("A170"), "Meningitis tuberculosa");
    assert.ok(![...d.keys()].some((c) => c.startsWith("G01")));
  });
  it("shared 4th-character subdivisions are applied to categories that point to them", () => {
    assert.equal(d.get("E110"), "Diabetes mellitus no insulinodependiente, con coma");
    assert.equal(d.get("E119"), "Diabetes mellitus no insulinodependiente, sin mención de complicación");
  });
  it("words split across tags stay whole", () => {
    assert.ok([...d.values()].some((t) => t.startsWith("Diabetes mellitus no")));
  });
});

describe("validateRows", () => {
  it("rejects too few rows, missing anchors, junk codes; dedupes", () => {
    assert.throws(() => validateRows([["I10", "Hipertensión"]]));
    assert.throws(() => validateRows([["I10", "Hipertensión esencial"], ["J00", "Resfriado"]], 3));
    const ok = validateRows([["I10", "Hipertensión esencial"], ["J00", "Resfriado"], ["J00", "otro"], ["XX", "mala"], ["A000", "Cólera"]], 3);
    assert.deepEqual(ok.map((r) => r[0]), ["I10", "J00", "A000"]);
  });
});

describe("fetchOpsCie10 (mocked network)", () => {
  it("reads the 22 chapter pages of the OPS tool (windows-1252) and returns the leaf codes", async () => {
    const urls: string[] = [];
    const page = Buffer.from(PAGE.replace("Cólera,", "Cólera,"), "latin1");
    const mock = (async (u: string | URL | Request) => {
      urls.push(String(u));
      return new Response(page, { status: 200 });
    }) as typeof fetch;
    const rows = await fetchOpsCie10(mock, 3);
    assert.equal(urls.length, PAHO_CHAPTERS);
    assert.ok(urls.every((u) => u.startsWith(PAHO_BASE_URL) && /CAP\d\d\.html$/.test(u)));
    assert.equal(new Map(rows).get("A009"), "Cólera, no especificado");
  });
  it("fails (so the caller keeps the fallback) when the site answers an error", async () => {
    const mock = (async () => new Response("no", { status: 503 })) as typeof fetch;
    await assert.rejects(() => fetchOpsCie10(mock, 3));
  });
});

describe("fallback and loading", () => {
  it("before the OPS list is loaded, a short built-in list with 3/4-character codes serves the common diagnoses", async () => {
    assert.equal(isCie10Loaded(), false);
    await ensureCie10(); // CIE10_REMOTE=0 in tests: no network
    assert.equal(isCie10Loaded(), false);
    assert.ok(cie10Size() < 100);
    const codes = suggestCodes("absceso dental").suggestions.map((s) => s.code);
    assert.ok(codes.includes("K04.7"), String(codes));
    assert.equal(resolveCode("CIE-10", "k047")!.code, "K04.7");
    assert.equal(resolveCode("CIE-10", "K02.52"), null, "no 5-character (CIE-10-ES) codes");
  });
  it("setCie10List swaps the list and resets the indexes", () => {
    setCie10List([["R05", "Tos"]]);
    assert.equal(isCie10Loaded(), true);
    assert.deepEqual(suggestCodes("tos").suggestions.map((s) => s.code), ["R05"]);
    assert.equal(resolveCode("CIE-10", "K04.7"), null);
  });
});
