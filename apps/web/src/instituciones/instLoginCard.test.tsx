/** /login: Clínicas y Hospitales is a first-class role card (flag-gated) that opens the institution login. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../i18n/context";
import { LoginPage } from "../pages/LoginPage";

const render = (path: string) =>
  renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [path] }, createElement(I18nProvider, null, createElement(LoginPage))));

describe("/login Clínicas y Hospitales card", () => {
  afterEach(() => delete process.env.VITE_INSTITUCIONES_ENABLED);

  it("flag on: normal role card labeled 'Clínicas y Hospitales', old text link removed", () => {
    process.env.VITE_INSTITUCIONES_ENABLED = "1";
    const html = render("/login");
    assert.match(html, /<button type="button" class="card role-card role-card--instituciones"[^>]*>.*?<strong>Clínicas y Hospitales<\/strong>/s);
    assert.equal((html.match(/class="card role-card/g) ?? []).length, 5);
    assert.ok(!html.includes("/instituciones/ingresar"));
    assert.ok(!html.includes("staff-login-entry"));
  });

  it("flag on: ?tipo=instituciones opens the institution form in the role layout, with register link", () => {
    process.env.VITE_INSTITUCIONES_ENABLED = "1";
    const html = render("/login?tipo=instituciones");
    assert.match(html, /<h1>Entrar como clínica u hospital<\/h1>/);
    assert.match(html, /class="btn btn-secondary btn-small role-back"/);
    assert.match(html, /<form class="card stack-form narrow"[^>]*aria-label="Ingreso de institución"/);
    assert.match(html, /href="\/instituciones\/registro"/);
  });

  it("flag off: no card, and ?tipo=instituciones falls back to the picker", () => {
    assert.ok(!render("/login").includes("Clínicas y Hospitales"));
    assert.ok(!render("/login?tipo=instituciones").includes("Ingreso de institución"));
  });
});

describe("Instituciones go-live wiring", () => {
  const src = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
  it("billing (F5) parts are hidden while billing is off", () => {
    assert.match(src("./InstLoginPage.tsx"), /billingEnabled\(\) && hasPerm\(me, "inst\.billing\.view"\)/);
    assert.match(src("./DoctorInstituciones.tsx"), /billingEnabled\(\) \? <DoctorClaimAuth/);
  });
  it("prerender/sitemap include institution search pages; admin nav links Instituciones", () => {
    assert.match(src("../../scripts/prerender.mjs"), /ssr\.INSTITUCIONES_ON[\s\S]*\/hospitales\/\$\{city\.slug\}/);
    assert.match(src("../components/AdminShell.tsx"), /to="\/admin\/instituciones"/);
  });
});
