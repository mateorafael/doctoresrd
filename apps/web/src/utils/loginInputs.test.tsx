/** Login fields must not be auto-capitalized by phone keyboards ("Admin" ≠ "admin" used to fail). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../i18n/context";
import { dict } from "../i18n/dict";
import { adminLoginErrorMessage } from "./adminLoginError";
import { AdminPage } from "../pages/AdminPage";
import { LoginPage } from "../pages/LoginPage";
import { readFileSync } from "node:fs";

const render = (el: ReturnType<typeof createElement>, path = "/") =>
  renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [path] }, createElement(I18nProvider, null, el)));

function usernameInputs(html: string): string[] {
  return html.match(/<input[^>]*autocomplete="username"[^>]*>/gi) ?? [];
}

describe("login inputs on phones", () => {
  for (const [name, el, path] of [
    ["/admin", createElement(AdminPage), "/admin"],
    ["/login (paciente)", createElement(LoginPage), "/login?tipo=paciente"],
  ] as const) {
    it(`${name}: username/email field has autocapitalize=none, autocorrect=off, no spellcheck`, () => {
      const inputs = usernameInputs(render(el, path));
      assert.ok(inputs.length > 0, "a username field is rendered");
      for (const i of inputs) {
        assert.match(i, /autoCapitalize="none"/i);
        assert.match(i, /autoCorrect="off"/i);
        assert.match(i, /spellCheck="false"/i);
      }
    });
  }
});

describe("/doctor portal (doctors + admin) login field", () => {
  it("is not auto-capitalized either (it accepts the admin username)", () => {
    // DoctorAreaPage reads import.meta.env at render time, so check the source.
    const src = readFileSync(new URL("../pages/DoctorAreaPage.tsx", import.meta.url), "utf8");
    const field = src.slice(src.indexOf('type={mode === "login" ? "text" : "email"}'), src.indexOf('type={mode === "login" ? "text" : "email"}') + 400);
    assert.match(field, /autoComplete="username"/);
    assert.match(field, /autoCapitalize="none"/);
    assert.match(field, /autoCorrect="off"/);
    assert.match(field, /spellCheck=\{false\}/);
  });
});

describe("admin login error message", () => {
  const t = (k: keyof typeof dict.es) => dict.es[k];
  it("wrong credentials → Spanish admin message, lockout keeps the API text", () => {
    assert.equal(adminLoginErrorMessage({ status: 401, message: "Invalid username or password" }, t), "Usuario o contraseña de administrador incorrectos.");
    assert.equal(adminLoginErrorMessage({ status: 429, message: "Demasiados intentos fallidos." }, t), "Demasiados intentos fallidos.");
  });
});

describe("/login role cards", () => {
  it("Farmacia and Laboratorio descriptions show no price", () => {
    const html = render(createElement(LoginPage), "/login");
    assert.ok(html.includes("Busca pacientes por cédula y despacha recetas."));
    assert.ok(html.includes("Busca pacientes, ve las órdenes de los médicos, márcalas procesadas y agrega resultados."));
    assert.ok(!/RD\$/.test(html), "no price on the role cards");
  });
});
