import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../i18n/context";
import { PricingPage } from "./PricingPage";
import { ContactPage } from "./ContactPage";
import { DeliveryPolicyPage, PaymentSecurityPage, PricingClausesPage, RefundPolicyPage } from "./PaymentPolicyPages";
import { PRIVACY_MD, PROVIDER_TERMS_MD, TERMS_MD } from "../legal/texts";
import { BUSINESS, businessInfo, fillBusinessTokens, quote, withBusinessIdentity } from "../utils/business";
import { DELIVERY_POLICY_MD_RAW } from "../legal/pagosRaw";

const wrap = (el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(I18nProvider, null, el)));

describe("datos del comercio y políticas de pago", () => {
  it("sin VITE_PUBLIC_RNC no se muestra RNC; dirección y teléfono sí", () => {
    assert.equal(BUSINESS.rnc, "");
    assert.equal(BUSINESS.phone, "849-581-8823");
  });
  it("rellena tokens sin duplicar el país ni dejar tokens", () => {
    const md = fillBusinessTokens(DELIVERY_POLICY_MD_RAW, businessInfo("402-2627477-3"));
    assert.doesNotMatch(md, /\{\{/);
    assert.match(md, /Comercio: DoctoresRD\.com \(\[Ver datos de contacto\]\(\/contacto\)\)\.\nRNC: 402-2627477-3\n/);
    assert.doesNotMatch(md, /República Dominicana, República Dominicana/);
  });
  it("PUBLIC_RNC vacío omite la línea del RNC por completo", () => {
    const md = fillBusinessTokens(DELIVERY_POLICY_MD_RAW, businessInfo(""));
    assert.doesNotMatch(md, /RNC|\{\{/);
    assert.match(md, /\(\[Ver datos de contacto\]\(\/contacto\)\)\.\n\n1\./);
    assert.doesNotMatch(withBusinessIdentity("X, RNC y domicilio disponibles a solicitud (", businessInfo("")), /RNC/);
  });
  it("términos y privacidad ya no dicen 'a solicitud'", () => {
    for (const md of [PRIVACY_MD, TERMS_MD, PROVIDER_TERMS_MD]) {
      assert.doesNotMatch(md, /a solicitud/);
      assert.match(md, /\[Ver datos de contacto\]\(\/contacto\)/);
      assert.doesNotMatch(md, /Rafael Mateo|persona física|Jardines|581-8823/);
      assert.doesNotMatch(md, /RNC 402|RNC y domicilio|RNC,/);
    }
  });
  it("las 4 políticas se renderizan sin tokens ni PENDIENTE", () => {
    for (const P of [RefundPolicyPage, PaymentSecurityPage, DeliveryPolicyPage, PricingClausesPage]) {
      const html = wrap(createElement(P));
      assert.doesNotMatch(html, /\{\{|PENDIENTE/);
      assert.doesNotMatch(html, /Rafael Mateo|persona física|Jardines|581-8823/);
      assert.match(html, /href="\/contacto"[^>]*>Ver datos de contacto/);
      assert.doesNotMatch(html, /RNC 402|RNC ,|RNC\s*\./);
    }
  });
  it("/precios (HandyPay, por defecto): US$ fijos con ITBIS incluido, anual visible, sin AZUL ni RD$", () => {
    const html = wrap(createElement(PricingPage, {}));
    assert.match(html, /US\$60\.00/);
    assert.match(html, /US\$50\.85/);
    assert.match(html, /US\$9\.15/);
    assert.match(html, /US\$648\.00/);
    assert.match(html, /US\$549\.15/);
    assert.match(html, /US\$98\.85/);
    assert.match(html, /US\$11\.80/);
    assert.match(html, /US\$127\.44/);
    assert.match(html, /ITBIS \(18%\) incluido/);
    assert.match(html, /Pagos procesados por HandyPay/);
    assert.doesNotMatch(html, /AZUL|RD\$|53\.10|573\.48/);
    assert.match(html, /aria-label="Visa"/);
    assert.match(html, /Gratis hasta previo aviso/);
  });
  it("/precios (AZUL latente): RD$ con equivalente US$, ITBIS aparte, logos y AZUL", () => {
    const html = wrap(createElement(PricingPage, { provider: "azul" as const }));
    assert.match(html, /equivalente a US\$45/);
    assert.match(html, /equivalente a US\$10/);
    assert.match(html, /equivalente a US\$486/);
    assert.match(html, /equivalente a US\$108/);
    assert.match(html, /12 meses con 10% de descuento/);
    assert.match(html, /ITBIS \(18%\)/);
    assert.match(html, /Pagos procesados por AZUL/);
    assert.match(html, /aria-label="Visa"/);
    assert.match(html, /aria-label="Mastercard"/);
    assert.match(html, /Gratis hasta previo aviso/);
    assert.match(html, /RD\$60\.5689 por US\$1/);
    assert.doesNotMatch(html, /PENDIENTE|\{\{/);
  });
  it("/contacto muestra los datos", () => {
    const html = wrap(createElement(ContactPage));
    assert.doesNotMatch(html, /RNC/);
    assert.match(html, /Los Jardines Metropolitanos/);
    assert.match(html, /contacto@doctoresrd.com/);
  });
  it("cotización: médico 45+n×10, institución n×10, ITBIS 18%, anual 12 meses −10%", () => {
    const cfg = { rate: 60, rateDate: "2026-10-30", annualMonths: 10 };
    const d = quote("doctor", 2, "monthly", cfg);
    assert.equal(d.subtotalUsd, 65);
    assert.equal(d.subtotalCents, 390000);
    assert.equal(d.itbisCents, 70200);
    assert.equal(d.totalCents, 460200);
    assert.equal(quote("institution", 0, "monthly", cfg).totalCents, 0);
    assert.equal(quote("institution", 3, "annual", cfg).subtotalUsd, 324);
    assert.equal(quote("doctor", 0, "annual", cfg).subtotalUsd, 486);
  });
});
