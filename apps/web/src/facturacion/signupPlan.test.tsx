import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { FREE_SIGNUP_NOTE, SignupPlanStep, type SignupPricing } from "./SignupPlanStep";
import { formatDop, quote } from "../utils/business";

const cfg = { rate: 60, rateDate: "2026-10-30", annualMonths: 12 };
const render = (p: SignupPricing, value: "monthly" | "annual" = "monthly") =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(SignupPlanStep, { value, onChange: () => undefined, pricing: p })));

describe("paso de plan en el registro de médico", () => {
  it("HandyPay (por defecto): Mensual US$60.00 y Anual US$648.00 con ITBIS incluido; auxiliar US$11.80 / US$127.44", () => {
    const html = render({ cfg, freeMode: true, billingMode: null });
    assert.match(html, /Mensual<\/strong> — US\$60\.00 al mes/);
    assert.match(html, /Anual<\/strong> — US\$648\.00 al año/);
    assert.match(html, /Precio sin ITBIS: US\$50\.85<\/span><br\/><span>ITBIS \(18%\): US\$9\.15<\/span>/);
    assert.match(html, /Precio sin ITBIS: US\$549\.15<\/span><br\/><span>ITBIS \(18%\): US\$98\.85<\/span>/);
    assert.doesNotMatch(html, /RD\$/); // sin tasa BCRD fijada no se muestra equivalente
    assert.match(html, /US\$11\.80 al mes o US\$127\.44 al año/);
    assert.doesNotMatch(html, /RD\$|AZUL|53\.10|573\.48/);
  });
  it("AZUL (latente): Mensual US$45 y Anual US$486 con RD$, ITBIS aparte y fecha de tasa", () => {
    const html = render({ cfg, freeMode: true, billingMode: "azul", displayProvider: "azul" });
    assert.match(html, /Mensual<\/strong> — US\$45/);
    assert.match(html, /Anual<\/strong> — US\$486/);
    const m = quote("doctor", 0, "monthly", cfg);
    assert.ok(html.includes(formatDop(m.subtotalCents)) && html.includes(formatDop(m.itbisCents)) && html.includes(formatDop(m.totalCents)));
    assert.match(html, /ITBIS \(18%\)/);
    assert.match(html, /30 de octubre de 2026/);
    assert.match(html, /US\$10 al mes o US\$108 al año/);
    assert.match(html, /paga el médico/);
    assert.ok(!/PENDIENTE/.test(html));
  });
  it("FREE_MODE: nota de gratis; sin FREE_MODE no aparece", () => {
    assert.ok(render({ cfg, freeMode: true, billingMode: null }).includes(FREE_SIGNUP_NOTE));
    assert.ok(!render({ cfg, freeMode: false, billingMode: "azul" }).includes(FREE_SIGNUP_NOTE));
  });
  it("marca el plan elegido", () => {
    assert.match(render({ cfg, freeMode: true, billingMode: null }, "annual"), /checked="" value="annual"/);
  });
  it("el registro envía el plan y abre el checkout solo sin FREE_MODE y con una pasarela activa (handypay o azul)", () => {
    const hook = readFileSync(new URL("../pages/useDoctorArea.tsx", import.meta.url), "utf8");
    assert.match(hook, /doctorRegister\(email, password, regName, regPlan\)/);
    assert.match(hook, /setStartCheckout\(!signupPricing\.freeMode && \(signupPricing\.billingMode === "handypay" \|\| signupPricing\.billingMode === "azul"\)\)/);
    const page = readFileSync(new URL("../pages/DoctorAreaPage.tsx", import.meta.url), "utf8");
    assert.match(page, /startCheckout \? <PaidBillingPanel owner="doctor" initialInterval=\{regPlan\} focus \/>/);
  });
});

describe("casilla de términos", () => {
  it("muestra la LEGAL_VERSION vigente, no 1.0", async () => {
    const { TermsCheckbox } = await import("../components/TermsCheckbox");
    const { LEGAL_VERSION } = await import("../utils/legal");
    const { I18nProvider } = await import("../i18n/context");
    for (const kind of ["provider", "patient", undefined] as const) {
      const h = renderToStaticMarkup(createElement(I18nProvider as never, null, createElement(MemoryRouter, null, createElement(TermsCheckbox as never, { kind, checked: false, onChange: () => undefined }))));
      if (kind !== "patient") assert.ok(h.includes(`(versión ${LEGAL_VERSION})`), String(kind));
      assert.ok(!h.includes("versión 1.0"));
    }
    assert.equal(LEGAL_VERSION, "1.5");
  });
});

describe("pie: columna Contacto", () => {
  it("solo email y enlace a /contacto (sin nombre, dirección ni teléfono)", () => {
    const src = readFileSync(new URL("../components/Layout.tsx", import.meta.url), "utf8");
    const col = src.slice(src.indexOf('data-testid="footer-business"'), src.indexOf("site-footer__bottom"));
    assert.ok(col.includes("BUSINESS.email") && col.includes('to="/contacto"'));
    for (const x of ["BUSINESS.name", "BUSINESS.address", "BUSINESS.phone"]) assert.ok(!col.includes(x), x);
  });
});

describe("búsqueda unificada doctores / clínicas", () => {
  it("pestañas en la portada, panel de clínicas con ciudad/tipo y sin enlace en el pie", async () => {
    process.env.VITE_INSTITUCIONES_ENABLED = "1";
    const { HomePage } = await import("../pages/HomePage");
    const { I18nProvider } = await import("../i18n/context");
    const r = (url: string) => renderToStaticMarkup(createElement(I18nProvider as never, null, createElement(MemoryRouter, { initialEntries: [url] }, createElement(HomePage))));
    const d = r("/");
    assert.match(d, /data-testid="search-tabs"/);
    assert.match(d, /aria-selected="true"[^>]*>Doctores</);
    assert.doesNotMatch(d, /inst-search-form/);
    const c = r("/?buscar=clinicas");
    assert.match(c, /aria-selected="true"[^>]*>Clínicas y hospitales</);
    assert.match(c, /data-testid="inst-search-form"/);
    assert.match(c, /Todas las ciudades/);
    assert.doesNotMatch(c, /href="\/clinicas\/|Clínicas en /);
    // El typewriter y el modo "idle" siguen en la pestaña de clínicas.
    assert.match(d, /home-page--idle/);
    assert.match(c, /home-page--idle/);
    assert.match(d, /class="hero-typer"/);
    assert.match(c, /class="hero-typer"/);
    // Antes de buscar: sin sección de resultados ni mensaje vacío.
    assert.doesNotMatch(c, /search-results|No encontramos|Cargando/);
    assert.doesNotMatch(d, /search-results|No encontramos/);
    // Con filtros en la URL (p. ej. redirección de /clinicas): sí hay resultados.
    assert.match(r("/?ciudad=Santiago&buscar=clinicas"), /class="search-results"/);
    const layout = readFileSync(new URL("../components/Layout.tsx", import.meta.url), "utf8");
    assert.doesNotMatch(layout, /to="\/clinicas"/);
    delete process.env.VITE_INSTITUCIONES_ENABLED;
  });
});
