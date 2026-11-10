/** Equivalente de referencia en RD$ (fechado, tasa BCRD fijada por el admin) e ITBIS en línea aparte, ES/EN. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../i18n/context";
import { PricingPage } from "../pages/PricingPage";
import { SignupPlanStep, SIGNUP_PRICING_FALLBACK } from "./SignupPlanStep";
import { HandypayQuoteSummary } from "./HandypayBilling";
import { DopRef, ItbisBreakdown } from "./DopReference";
import {
  HP_AUXILIAR_ANNUAL_CENTS, HP_AUXILIAR_MONTHLY_CENTS, HP_DOCTOR_ANNUAL_CENTS, HP_DOCTOR_MONTHLY_CENTS, HP_ITBIS_SPLITS,
  formatDopReference, hpQuote, rateRefFromPricing, splitItbisIncluded, type BcrdRateRef,
} from "../utils/business";

const wrap = (el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(I18nProvider, null, el)));
const RATE: BcrdRateRef = { rate: 63, rateDate: "2026-11-10" };
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

function withLang<T>(lang: "es" | "en", fn: () => T): T {
  const g = globalThis as { localStorage?: unknown };
  const prev = g.localStorage;
  g.localStorage = { getItem: () => lang, setItem: () => undefined };
  try { return fn(); } finally { g.localStorage = prev; }
}

describe("ITBIS: desgloses exactos de los precios HandyPay", () => {
  it("60.00 = 50.85 + 9.15; 648.00 = 549.15 + 98.85; 11.80 = 10.00 + 1.80; 127.44 = 108.00 + 19.44", () => {
    const want: [number, number, number][] = [
      [HP_DOCTOR_MONTHLY_CENTS, 5085, 915], [HP_DOCTOR_ANNUAL_CENTS, 54915, 9885],
      [HP_AUXILIAR_MONTHLY_CENTS, 1000, 180], [HP_AUXILIAR_ANNUAL_CENTS, 10800, 1944],
    ];
    for (const [total, net, itbis] of want) {
      assert.deepEqual(HP_ITBIS_SPLITS[total], { netCents: net, itbisCents: itbis });
      assert.deepEqual(splitItbisIncluded(total), { netCents: net, itbisCents: itbis });
      assert.equal(net + itbis, total);
    }
    const q = hpQuote("doctor", 2, "annual")!;
    assert.deepEqual(q.lines.map((l) => [l.netCents, l.itbisCents]), [[54915, 9885], [21600, 3888]]);
  });
});

describe("equivalente RD$ de referencia", () => {
  it("formato fechado ES/EN, redondeado al peso", () => {
    assert.equal(formatDopReference(6000, RATE), "≈ RD$3,780 (tasa BCRD del 10/11/2026)");
    assert.equal(formatDopReference(6000, RATE, "en"), "≈ RD$3,780 (BCRD rate of Nov 10, 2026)");
    assert.equal(formatDopReference(64800, { rate: 60.5689, rateDate: "2026-10-30" }), "≈ RD$39,249 (tasa BCRD del 30/10/2026)");
  });
  it("solo con tasa fijada: API anterior sin rateSet, rateSet=false o datos inválidos → se oculta", () => {
    assert.deepEqual(rateRefFromPricing({ rate: 63, rateDate: "2026-11-10", rateSet: true }), RATE);
    assert.equal(rateRefFromPricing({ rate: 60.5689, rateDate: "2026-10-30" }), null); // prod API actual
    assert.equal(rateRefFromPricing({ rate: 60.5689, rateDate: "2026-10-30", rateSet: false }), null);
    assert.equal(rateRefFromPricing({ rate: 0, rateDate: "2026-11-10", rateSet: true }), null);
    assert.equal(rateRefFromPricing({ rate: 63, rateDate: "10/11/2026", rateSet: true }), null);
    assert.equal(rateRefFromPricing(null), null);
    assert.equal(renderToStaticMarkup(createElement(DopRef, { cents: 6000, rate: null })), "");
  });
});

describe("/precios (HandyPay) con y sin tasa", () => {
  it("con tasa: equivalente fechado junto a cada precio US$ y aclaración de referencia", () => {
    const html = wrap(createElement(PricingPage, { rateRef: RATE }));
    assert.match(html, /US\$60\.00<\/strong><span[^>]*data-testid="dop-ref"[^>]*> ≈ RD\$3,780 \(tasa BCRD del 10\/11\/2026\)/);
    assert.match(html, /US\$648\.00<\/strong><span[^>]*> ≈ RD\$40,824 \(tasa BCRD del 10\/11\/2026\)/);
    assert.match(html, /US\$9\.15<span[^>]*> ≈ RD\$576 /);
    assert.match(html, /US\$11\.80<span[^>]*> ≈ RD\$743 /);
    assert.match(html, /US\$127\.44<\/strong><span[^>]*> ≈ RD\$8,029 /);
    // Cada US$ de las tablas (4 filas × 3 columnas) + 5 en "Cómo se calcula" lleva su equivalente.
    assert.equal(count(html, /data-testid="dop-ref"/g), 17);
    assert.equal(count(html, /US\$\d/g), 17 + 1); // + "RD$63.0000 por US$1" de la aclaración
    assert.match(html, /data-testid="dop-ref-note"[^>]*>Los montos en RD\$ \(≈\) son solo una referencia[^<]*RD\$63\.0000 por US\$1 del 10\/11\/2026\. El cobro se hace en dólares \(US\$\)/);
  });
  it("sin tasa fijada (o API vieja): no aparece ningún RD$ en la vista HandyPay", () => {
    const html = wrap(createElement(PricingPage, {}));
    assert.doesNotMatch(html, /RD\$/);
    assert.doesNotMatch(html, /dop-ref/);
    assert.match(html, /US\$60\.00/);
  });
  it("inglés: equivalente y aclaración en inglés", () => {
    const html = withLang("en", () => wrap(createElement(PricingPage, { rateRef: RATE })));
    assert.match(html, /≈ RD\$3,780 \(BCRD rate of Nov 10, 2026\)/);
    assert.match(html, /RD\$ amounts \(≈\) are for reference only[^<]*RD\$63\.0000 per US\$1 of Nov 10, 2026\. You are charged in US dollars/);
    assert.match(html, /title="Reference equivalent in RD\$; you are charged in US\$"/);
  });
});

describe("resumen previo al pago (registro y Mi plan)", () => {
  it("registro: ITBIS en línea aparte con los desgloses exactos y RD$ de referencia", () => {
    const html = wrap(createElement(SignupPlanStep, { value: "monthly", onChange: () => undefined, pricing: { ...SIGNUP_PRICING_FALLBACK, rateRef: RATE } }));
    assert.match(html, /data-testid="signup-itbis-monthly"><span>Precio sin ITBIS: US\$50\.85<span[^>]*> ≈ RD\$3,204 \(tasa BCRD del 10\/11\/2026\)<\/span><\/span><br\/><span>ITBIS \(18%\): US\$9\.15<span[^>]*> ≈ RD\$576 [^<]*<\/span><\/span><br\/><span><strong>Total \(ITBIS incluido\): US\$60\.00<\/strong>/);
    assert.match(html, /data-testid="signup-itbis-annual"><span>Precio sin ITBIS: US\$549\.15[\s\S]*?ITBIS \(18%\): US\$98\.85[\s\S]*?Total \(ITBIS incluido\): US\$648\.00/);
    assert.match(html, /data-testid="dop-ref-note"/);
  });
  it("registro sin tasa: desglose ITBIS sí, RD$ no", () => {
    const html = wrap(createElement(SignupPlanStep, { value: "monthly", onChange: () => undefined, pricing: SIGNUP_PRICING_FALLBACK }));
    assert.match(html, /ITBIS \(18%\): US\$9\.15/);
    assert.doesNotMatch(html, /RD\$/);
  });
  it("Mi plan / checkout: por línea, sin ITBIS + ITBIS = total, con RD$; auxiliares por cantidad", () => {
    const q = hpQuote("doctor", 2, "monthly")!;
    const html = wrap(createElement(HandypayQuoteSummary, { lines: q.lines, per: "al mes", rate: RATE, twoSteps: true }));
    assert.match(html, /Plan médico: <strong>US\$60\.00<\/strong><span[^>]*> ≈ RD\$3,780 \(tasa BCRD del 10\/11\/2026\)<\/span> al mes/);
    assert.match(html, /Cuentas de auxiliar × 2: <strong>US\$23\.60<\/strong><span[^>]*> ≈ RD\$1,487 /);
    assert.match(html, /data-testid="handypay-itbis-seats"><span>Precio sin ITBIS: US\$20\.00[\s\S]*?ITBIS \(18%\): US\$3\.60[\s\S]*?Total \(ITBIS incluido\): US\$23\.60/);
    assert.match(html, /data-testid="dop-ref-note"/);
    const en = withLang("en", () => wrap(createElement(ItbisBreakdown, { totalCents: 64800, rate: RATE })));
    assert.match(en, /Price before ITBIS: US\$549\.15[\s\S]*ITBIS \(18%\): US\$98\.85[\s\S]*Total \(ITBIS included\): US\$648\.00<\/strong><span[^>]*> ≈ RD\$40,824 \(BCRD rate of Nov 10, 2026\)/);
    const none = wrap(createElement(HandypayQuoteSummary, { lines: q.lines, per: "al mes", rate: null }));
    assert.doesNotMatch(none, /RD\$/);
    assert.match(none, /ITBIS \(18%\): US\$9\.15/);
  });
});

