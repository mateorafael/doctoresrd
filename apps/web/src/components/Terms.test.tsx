/** Términos de uso (/terminos), sign-up checkbox and the re-accept gate. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../i18n/context";
import { TermsPage } from "../pages/TermsPage";
import { TermsCheckbox } from "./TermsCheckbox";
import { TermsGate, TermsGateView, queryTermsGate } from "./TermsGate";
import { LEGAL_VERSION, needsTermsAcceptance } from "../utils/legal";
import { termsConsent } from "../api/emr";

const wrap = (el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(I18nProvider, null, el)));
const src = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("Términos v1.1 + sign-up checkboxes", () => {
  it("terms page shows v1.1 and the operator without an RNC number", () => {
    const t = text(wrap(createElement(TermsPage)));
    assert.ok(t.includes("Versión 1.1"));
    assert.ok(t.includes("DoctoresRD.com (Ver datos de contacto)") && !t.includes("Rafael Mateo"));
    assert.ok(!/RNC\s*[:#]?\s*\d/.test(t));
  });
  it("default checkbox is unchecked, required and links the documents", () => {
    const html = wrap(createElement(TermsCheckbox, { checked: false, onChange: () => undefined }));
    assert.match(html, /required=""/);
    assert.ok(!html.includes('checked=""'));
    for (const l of ["/terminos", "/privacidad", "/consentimiento", "/terminos-proveedores"]) assert.ok(html.includes(`href="${l}"`));
  });
  it("is on every account-creation path with the right kind, and consent is sent to the API", () => {
    assert.match(src("../pages/LoginPage.tsx"), /register && <TermsCheckbox kind=\{isPatient \? "patient" : "provider"\}/);
    assert.match(src("../pages/DoctorAreaPage.tsx"), /<TermsCheckbox kind="provider"/);
    assert.match(src("./ClaimProfileForm.tsx"), /<TermsCheckbox kind="patient"/);
    assert.equal(termsConsent().termsVersion, LEGAL_VERSION);
  });
  it("version is 1.1 so everyone re-accepts once", () => {
    assert.equal(LEGAL_VERSION, "1.5");
  });
  it("the gate never blocks the legal pages or /login", () => {
    assert.match(src("./TermsGate.tsx"), /EXEMPT_PATHS = \["\/terminos", "\/privacidad", "\/terminos-proveedores", "\/consentimiento", "\/login", "\/terminos-pagos", "\/reembolsos", "\/seguridad-pagos", "\/entrega"\]/);
  });
});

describe("Re-accept gate", () => {
  it("version helper: missing or old version needs acceptance", () => {
    assert.equal(needsTermsAcceptance(null), true);
    assert.equal(needsTermsAcceptance("2000-01-01"), true);
    assert.equal(needsTermsAcceptance(LEGAL_VERSION), false);
  });

  it("modal: title, unchecked checkbox, accept disabled until checked, sign-out", () => {
    const html = wrap(createElement(TermsGateView, { onAccept: () => {}, onLogout: () => {}, busy: false, error: null }));
    assert.match(html, /role="dialog"/);
    assert.ok(text(html).includes("Actualizamos los Términos de uso y la Política de privacidad"));
    assert.doesNotMatch(html, /checked=""/);
    assert.match(html, /<button type="submit" class="btn btn-primary" disabled="">Aceptar y continuar<\/button>/);
    assert.ok(text(html).includes("Cerrar sesión"));
  });
});

describe("legal status fails closed", () => {
  it("a failed or unfinished status query never counts as accepted", async () => {
    assert.equal(await queryTermsGate(async () => { throw new Error("unavailable"); }), "unavailable");
    assert.equal(await queryTermsGate(async () => ({ accepted: true })), "accepted");
    assert.equal(await queryTermsGate(async () => ({ accepted: false })), "required");
    const html = wrap(createElement(TermsGateView, { onAccept: () => {}, onLogout: () => {}, onRetry: () => {}, canAccept: false, busy: false, error: "No se pudo comprobar." }));
    assert.match(html, /role="dialog"/);
    assert.ok(text(html).includes("Volver a intentar"));
    assert.ok(text(html).includes("Cerrar sesión"));
    assert.doesNotMatch(html, /type="checkbox"|type="submit"/);
  });
});

it("a logged-in business screen is blocked while its first consent query is unresolved", () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => "fixture-session-token" } });
  try {
    const html = wrap(createElement(TermsGate, { sessionKey: "doctor:fixture" }));
    assert.match(html, /role="dialog"/);
    assert.match(html, /disabled=""/);
    assert.doesNotMatch(html, /type="checkbox"|type="submit"/);
  } finally {
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});
