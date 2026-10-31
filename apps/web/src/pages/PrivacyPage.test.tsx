import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../i18n/context";
import { TermsCheckbox } from "../components/TermsCheckbox";
import { PrivacyPage } from "./PrivacyPage";
import { PatientConsentPage, ProviderTermsPage } from "./TermsPage";

const wrap = (el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(I18nProvider, null, el)));

describe("v1.1 legal pages", () => {
  it("privacy, provider terms and consent render version 1.1 without draft markers", () => {
    for (const [P, v] of [[PrivacyPage, "Versión 1.3"], [ProviderTermsPage, "Versión 1.1"], [PatientConsentPage, "Versión 1.3"]] as const) {
      const html = wrap(createElement(P));
      assert.ok(html.includes(v));
      assert.ok(!html.includes("BORRADOR"));
    }
  });
  it("patient signup renders the consent '[ ]' as a real, required, unchecked checkbox", () => {
    const html = wrap(createElement(TermsCheckbox, { kind: "patient", checked: false, onChange: () => undefined }));
    assert.match(html, /<input type="checkbox" required=""/);
    assert.ok(!html.includes("checked=\"\""));
    assert.ok(!html.includes("[ ]"));
    assert.ok(html.includes("Acepto — Versión 1.3"));
  });
  it("provider signup links the provider terms", () => {
    const html = wrap(createElement(TermsCheckbox, { kind: "provider", checked: false, onChange: () => undefined }));
    assert.ok(html.includes("/terminos-proveedores"));
  });
});
