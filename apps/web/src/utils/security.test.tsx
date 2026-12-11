import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../i18n/context";
import { AdminReportsList } from "../components/AdminReportsPanel";
import { checkPasswordPolicy, safeHttpUrl } from "./security";

describe("web security helpers", () => {
  it("has no local copy: re-exports packages/shared/src/security.ts", () => {
    const web = readFileSync(new URL("./security.ts", import.meta.url), "utf8");
    assert.match(web, /export \* from "\.\.\/\.\.\/\.\.\/\.\.\/packages\/shared\/src\/security";/);
    assert.ok(!/export (function|const|type|interface) /.test(web), "no duplicated definitions in the web copy");
  });

  it("safeHttpUrl only allows absolute http(s) URLs", () => {
    for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "vbscript:x", "java\nscript:alert(1)", "/relative", ""]) {
      assert.equal(safeHttpUrl(bad), null, bad);
    }
    assert.equal(safeHttpUrl("https://www.doctoresrd.com/doctor"), "https://www.doctoresrd.com/doctor");
  });

  it("password policy mirrors the API (≥10 chars, not common)", () => {
    assert.equal(checkPasswordPolicy("password123").ok, false);
    assert.equal(checkPasswordPolicy("Una-Clave-Larga-1").ok, true);
  });

  it("admin Reportes never renders a javascript: page URL as a link", () => {
    const html = renderToStaticMarkup(
      createElement(
        I18nProvider,
        null,
        createElement(AdminReportsList, {
          busyId: null,
          onToggle: () => undefined,
          reports: [
            { id: "rep-x", type: "other", description: "XSS", pageUrl: "javascript:alert(document.domain)", resolved: false, emailSent: false, createdAt: "2026-09-25T14:00:00.000Z" },
          ],
        })
      )
    );
    assert.ok(!/href="javascript:/i.test(html), html);
    assert.match(html, /javascript:alert/); // shown as text only
  });
});
