import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../i18n/context";
import { emrDictEs } from "../i18n/emrDict";
import { normalizeWhatsapp, whatsappLink } from "../utils/whatsapp";
import { WhatsappButton } from "./WhatsappButton";
import { WhatsappFields, whatsappDraftError, whatsappDraftFrom } from "./WhatsappFields";
import { PrivacyPage } from "../pages/PrivacyPage";
import { MemoryRouter } from "react-router-dom";

const wrap = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(I18nProvider, null, el)));

describe("whatsapp helper mirror", () => {
  it("is byte-identical to packages/shared/src/whatsapp.ts", () => {
    const shared = readFileSync(new URL("../../../../packages/shared/src/whatsapp.ts", import.meta.url), "utf8");
    const web = readFileSync(new URL("../utils/whatsapp.ts", import.meta.url), "utf8");
    assert.equal(web, shared, "copy packages/shared/src/whatsapp.ts over the web mirror");
  });
  it("normalizes DR and international numbers", () => {
    assert.deepEqual(normalizeWhatsapp("(809) 555-1234"), { ok: true, value: "18095551234" });
    assert.deepEqual(normalizeWhatsapp("+34 612 345 678"), { ok: true, value: "34612345678" });
    assert.deepEqual(normalizeWhatsapp("2125550100"), { ok: false, code: "INVALID_WHATSAPP" });
  });
});

describe("WhatsappButton (public profile)", () => {
  it("links to wa.me with a Spanish message mentioning DoctoresRD, new tab, noopener", () => {
    const html = wrap(createElement(WhatsappButton, { number: "18095551234", doctorName: "Dra. María Fernández" }));
    assert.match(html, /href="https:\/\/wa\.me\/18095551234\?text=/);
    assert.ok(html.includes('target="_blank"'));
    assert.match(html, /rel="noopener noreferrer"/);
    assert.ok(html.includes("Escribir por WhatsApp"));
    const href = /href="([^"]+)"/.exec(html)![1]!.replace(/&amp;/g, "&");
    assert.ok(decodeURIComponent(href.split("text=")[1]!).includes("DoctoresRD"));
    assert.equal(href, whatsappLink("18095551234", "Dra. María Fernández"));
  });
  it("renders nothing without a (public) number", () => {
    assert.equal(wrap(createElement(WhatsappButton, { number: undefined, doctorName: "X" })), "");
    assert.equal(wrap(createElement(WhatsappButton, { number: "", doctorName: "X" })), "");
    assert.equal(wrap(createElement(WhatsappButton, { number: "no-digits", doctorName: "X" })), "");
  });
});

describe("WhatsappFields (doctor editor)", () => {
  it("optional input, hint, public checkbox", () => {
    const html = wrap(createElement(WhatsappFields, { value: { number: "", isPublic: false }, onChange: () => {} }));
    for (const s of ["WhatsApp (opcional)", "Mostrar mi WhatsApp en mi perfil público", "+1 809 555 1234"]) assert.ok(html.includes(s), s);
    assert.ok(!html.includes('role="alert"'));
  });
  it("shows the validation message for a bad number", () => {
    const html = wrap(createElement(WhatsappFields, { value: { number: "12345", isPublic: false }, onChange: () => {} }));
    assert.ok(html.includes("WhatsApp inválido"));
  });
  it("draft ↔ errors", () => {
    assert.deepEqual(whatsappDraftFrom({ whatsappNumber: "18095551234", whatsappPublic: true }), { number: "+1 809 555 1234", isPublic: true });
    assert.deepEqual(whatsappDraftFrom({ whatsappPublic: true }), { number: "", isPublic: false });
    assert.equal(whatsappDraftError({ number: "", isPublic: false }), null);
    assert.equal(whatsappDraftError({ number: "", isPublic: true }), "whatsappNeedNumber");
    assert.equal(whatsappDraftError({ number: "abc", isPublic: false }), "whatsappInvalid");
    assert.equal(whatsappDraftError({ number: "+1 809 555 1234", isPublic: true }), null);
  });
});

describe("privacy policy + SEO", () => {
  it("privacy mentions doctors may publish a WhatsApp number", () => {
    const html = wrap(createElement(PrivacyPage));
    assert.ok(html.includes("WhatsApp"));
    assert.ok(html.includes("Mostrar mi WhatsApp en mi perfil público"));
  });
  it("copy exists", () => {
    assert.equal(emrDictEs.whatsappButton, "Escribir por WhatsApp");
  });
  it("SEO prerender content never mentions WhatsApp", () => {
    const seo = readFileSync(new URL("../seo/content.ts", import.meta.url), "utf8");
    assert.ok(!/whatsapp/i.test(seo), "WhatsApp numbers are not part of the prerendered text or JSON-LD");
  });
});

