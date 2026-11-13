/** Textos legales v1.5 (Compliance, aprobados por el titular el 13-nov-2026): páginas públicas y aviso de nueva aceptación. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../i18n/context";
import { PrivacyPage } from "./PrivacyPage";
import { DeliveryPolicyPage, PaymentSecurityPage, PricingClausesPage, RefundPolicyPage } from "./PaymentPolicyPages";
import { TermsGateView } from "../components/TermsGate";
import { LEGAL_CHANGED_DOCS } from "../legal/pagos";
import { LEGAL_VERSION } from "../utils/legal";

const wrap = (el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(I18nProvider, null, el)));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("v1.5: cinco textos publicados", () => {
  const pages = [
    [PrivacyPage, "Versión 1.5 — Vigente desde 13 de noviembre de 2026", "HandyPay, Inc. y Stripe"],
    [PricingClausesPage, "Versión 1.3 — Vigente desde 13 de noviembre de 2026", "US$60.00 por mes"],
    [RefundPolicyPage, "Versión 1.3 — Vigente desde 13 de noviembre de 2026", "a través de HandyPay y Stripe"],
    [PaymentSecurityPage, "Versión 1.3 — Vigente desde 13 de noviembre de 2026", "HandyPay, que opera sobre Stripe Connect"],
    [DeliveryPolicyPage, "Versión 1.3 — Vigente desde 13 de noviembre de 2026", "no es un comprobante fiscal"],
  ] as const;
  for (const [Page, label, marker] of pages) {
    it(`${label.slice(0, 12)} · ${marker}`, () => {
      const t = text(wrap(createElement(Page)));
      assert.ok(t.includes(label), label);
      assert.ok(t.includes(marker), marker);
      assert.doesNotMatch(t, /\{\{|PENDIENTE|BORRADOR|Borrador|aún no vigente|Cambios respecto|LEGAL_VERSION|AZUL/);
      assert.doesNotMatch(t, /RNC\s*:?\s*(\{|$)/);
    });
  }
  it("privacidad: sin RNC configurado no queda línea de RNC y enlaza las políticas de los procesadores", () => {
    const html = wrap(createElement(PrivacyPage));
    assert.ok(html.includes('href="https://tryhandypay.com/privacy"') && html.includes('href="https://stripe.com/privacy"'));
    assert.ok(text(html).includes("Código Tributario"));
  });
  it("cláusulas: la numeración sigue después de la lista del desglose de ITBIS", () => {
    const html = wrap(createElement(PricingClausesPage));
    assert.match(html, /<ol start="3">/);
  });
  it("LEGAL_VERSION es 1.5 y el aviso de nueva aceptación lista los cinco documentos cambiados", () => {
    assert.equal(LEGAL_VERSION, "1.5");
    const html = wrap(createElement(TermsGateView, { onAccept: () => {}, onLogout: () => {}, busy: false, error: null }));
    assert.equal(LEGAL_CHANGED_DOCS.length, 5);
    for (const d of LEGAL_CHANGED_DOCS) assert.ok(html.includes(`href="${d.path}"`) && html.includes(d.label), d.path);
  });
});
