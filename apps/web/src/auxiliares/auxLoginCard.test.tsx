/** /login: Profesionales Auxiliares is a first-class role card (flag-gated), using the staff auth backend. */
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
const src = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

describe("/login Profesionales Auxiliares card", () => {
  afterEach(() => delete process.env.VITE_AUXILIARES_ENABLED);

  it("flag on: renders a normal role card labeled exactly 'Profesionales Auxiliares', no side link", () => {
    process.env.VITE_AUXILIARES_ENABLED = "1";
    const html = render("/login");
    assert.match(html, /<button type="button" class="card role-card role-card--auxiliares"[^>]*>.*?<strong>Profesionales Auxiliares<\/strong>/s);
    assert.equal((html.match(/class="card role-card/g) ?? []).length, 5);
    assert.ok(!html.includes("/auxiliares/entrar"));
    assert.ok(!/personal de un consultorio/i.test(html));
    assert.ok(!html.includes("staff-login-entry\"><a href=\"/auxiliares"));
  });

  it("flag off: no auxiliares card", () => {
    const html = render("/login");
    assert.ok(!html.includes("Profesionales Auxiliares"));
    assert.equal((html.match(/class="card role-card/g) ?? []).length, 4);
  });

  it("?tipo=auxiliares shows the same login layout (title, back button, card form)", () => {
    process.env.VITE_AUXILIARES_ENABLED = "1";
    const html = render("/login?tipo=auxiliares");
    assert.match(html, /<h1>Entrar como Profesional Auxiliar<\/h1>/);
    assert.match(html, /class="btn btn-secondary btn-small role-back"/);
    assert.match(html, /<form class="card stack-form narrow"/);
    assert.match(html, /autoComplete="username"|autocomplete="username"/i);
    assert.match(html, /href="\/auxiliares\/recuperar"/);
  });

  it("?tipo=auxiliares with flag off falls back to the picker", () => {
    const html = render("/login?tipo=auxiliares");
    assert.ok(!html.includes("Entrar como Profesional Auxiliar"));
  });

  it("form authenticates via staffApi (drd_staff cookie + CSRF), not the account/Bearer session", () => {
    const f = src("./StaffLoginForm.tsx");
    assert.match(f, /staffApi\.login\(email, password, needsTotp \? code : undefined\)/);
    assert.ok(!/setAccountSession|emrApi/.test(f));
  });

  it("/auxiliares/entrar redirects to /login?tipo=auxiliares; portal header uses the category label", () => {
    const p = src("./portal/StaffPortal.tsx");
    assert.match(p, /path="entrar" element=\{<Navigate to="\/login\?tipo=auxiliares" replace \/>\}/);
    assert.match(p, /Portal de Profesionales Auxiliares/);
    assert.ok(!/Entrar como auxiliar|personal de un consultorio/.test(p));
  });

  it("footer credit is small and subtle", () => {
    assert.match(src("../theme.css"), /\.site-footer \.site-footer__credit \{[^}]*font-size: 0\.6875rem/);
  });
});
