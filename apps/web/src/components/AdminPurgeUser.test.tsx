import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../i18n/context";
import { dict } from "../i18n/dict";
import { AdminPurgeUser, purgeConfirmationOk } from "./AdminPurgeUser";
import type { AdminUserDetail } from "../api/emr";

const d = { name: "María  Pérez", email: "Maria@Example.com", cedula: "001-2000000-5" };

describe("AdminPurgeUser", () => {
  it("confirmation: name, email or cédula (any case / formatting); nothing else", () => {
    for (const ok of ["maría pérez", " MARÍA PÉREZ ", "maria@example.com", "001-2000000-5", "00120000005"]) assert.ok(purgeConfirmationOk(d, ok), ok);
    for (const bad of ["", "   ", "maria", "00120000006", "borrar"]) assert.ok(!purgeConfirmationOk(d, bad), bad);
    assert.ok(!purgeConfirmationOk({ name: "X", email: null, cedula: null }, ""));
  });

  it("renders a danger button (modal closed) and has es + en copy", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, null, createElement(AdminPurgeUser, { token: "t", detail: { ...d, type: "patient", id: "p1" } as AdminUserDetail, onDeleted() {}, onAuthError() {} }))
    );
    assert.match(html, /btn btn-danger/);
    assert.match(html, /data-testid="purge-open"/);
    assert.ok(!html.includes("purge-dialog"));
    for (const lang of ["es", "en"] as const)
      for (const k of ["adminPurgeButton", "adminPurgeWarn", "adminPurgeType", "adminPurgeConfirm", "adminPurgeDependentsAlso"] as const) assert.ok(dict[lang][k], `${lang}.${k}`);
  });
});
