import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../i18n/context";
import type { CodedItem } from "../utils/emr";
import { CodeSuggestions, CodeSuggestionsView, CodedNote, codeKey } from "./CodeSuggestions";

const R05: CodedItem = { system: "CIE-10", code: "R05", display: "Tos" };
const HBA: CodedItem = { system: "LOINC", code: "4548-4", display: "Hemoglobina glicosilada (HbA1c)" };
const F41: CodedItem = { system: "DSM-5", code: "F41.9", display: "Trastorno de ansiedad, no especificado" };
const wrap = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(I18nProvider, null, el));
const noop = () => {};

describe("CodeSuggestionsView", () => {
  it("suggestions are buttons to confirm; nothing is confirmed on its own", () => {
    const html = wrap(createElement(CodeSuggestionsView, { suggestions: [R05, HBA, F41], negated: [], confirmed: [], onConfirm: noop, onRemove: noop }));
    assert.ok(html.includes("Códigos sugeridos"));
    assert.ok(html.includes("sin IA"));
    for (const c of [R05, HBA, F41]) assert.ok(html.includes(`aria-label="Confirmar código ${c.system} ${c.code}"`), c.code);
    assert.ok(!html.includes("Nota codificada"), "no coded note until the doctor confirms something");
    assert.ok(html.includes("LOINC®"), "LOINC attribution when LOINC codes are suggested");
  });
  it("CIE-10 suggestions carry the OMS/OPS attribution (no Spain notice, no may-differ text)", () => {
    const html = wrap(createElement(CodeSuggestionsView, { suggestions: [R05], negated: [], confirmed: [], onConfirm: noop, onRemove: noop }));
    assert.ok(html.includes('data-testid="cie-notice"'));
    assert.ok(html.includes("OMS/OPS"));
    assert.ok(!html.includes("Ministerio de Sanidad") && !html.includes("puede diferir"));
  });
  it("confirmed codes appear as the coded note and are no longer offered", () => {
    const html = wrap(createElement(CodeSuggestionsView, { suggestions: [R05, HBA], negated: [], confirmed: [R05], onConfirm: noop, onRemove: noop }));
    assert.ok(html.includes("Nota codificada"));
    assert.ok(html.includes("Quitar código R05"));
    assert.ok(!html.includes('aria-label="Confirmar código CIE-10 R05"'));
    assert.ok(html.includes('aria-label="Confirmar código LOINC 4548-4"'));
    // Coded note comes first (right under the comment), then the remaining suggestions.
    assert.ok(html.indexOf("Nota codificada") < html.indexOf("Códigos sugeridos"));
  });
  it("shows what was ignored because it was negated", () => {
    const html = wrap(createElement(CodeSuggestionsView, { suggestions: [R05], negated: ["fiebre"], confirmed: [], onConfirm: noop, onRemove: noop }));
    assert.ok(html.includes("Ignorado por estar negado:"));
    assert.ok(html.includes("fiebre"));
  });
  it("renders nothing when there is nothing to show", () => {
    const html = wrap(createElement(CodeSuggestionsView, { suggestions: [], negated: [], confirmed: [], onConfirm: noop, onRemove: noop }));
    assert.ok(!html.includes("Códigos sugeridos") && !html.includes("Nota codificada"));
  });
  it("codeKey separates systems", () => {
    assert.notEqual(codeKey(R05), codeKey({ ...R05, system: "DSM-5" }));
  });
});

describe("CodeSuggestions (container)", () => {
  it("starts empty: server-side render never auto-adds codes", () => {
    const html = wrap(createElement(CodeSuggestions, { token: "t", text: "tos persistente", confirmed: [], onChange: noop }));
    assert.ok(!html.includes("Nota codificada"));
  });
});

describe("CodedNote (record)", () => {
  it("lists the confirmed codes under the comment", () => {
    const html = wrap(createElement(CodedNote, { codes: [R05, HBA] }));
    assert.ok(html.includes('data-testid="coded-note"'));
    for (const s of ["Nota codificada", "CIE-10", "R05", "Tos", "LOINC", "4548-4"]) assert.ok(html.includes(s), s);
    assert.ok(!html.includes("<button"), "read-only");
  });
  it("renders nothing without codes", () => {
    assert.equal(wrap(createElement(CodedNote, { codes: undefined })), "");
    assert.equal(wrap(createElement(CodedNote, { codes: [] })), "");
  });
});
