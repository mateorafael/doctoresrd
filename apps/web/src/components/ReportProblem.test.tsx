import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../i18n/context";
import { dict } from "../i18n/dict";
import { Layout } from "./Layout";
import { ReportProblemFormView, ReportProblemProvider, type ReportProblemFormViewProps } from "./ReportProblem";
import { AdminReportsList } from "./AdminReportsPanel";
import {
  buildReportPayload,
  emptyReportDraft,
  readLoggedInContactEmail,
  reportErrorMessage,
} from "../utils/reportProblem";

function render(el: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(I18nProvider, null, el))
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}

const noop = () => {};

function formProps(over: Partial<ReportProblemFormViewProps> = {}): ReportProblemFormViewProps {
  return {
    draft: emptyReportDraft(),
    onChange: noop,
    onSubmit: noop,
    onClose: noop,
    busy: false,
    error: null,
    success: false,
    pageUrl: "https://www.doctoresrd.com/doctors/doc-1",
    ...over,
  };
}

describe("web problemReports mirror", () => {
  it("has no local copy: re-exports packages/shared/src/problemReports.ts", () => {
    const web = readFileSync(new URL("../utils/problemReports.ts", import.meta.url), "utf8");
    assert.match(web, /export \* from "\.\.\/\.\.\/\.\.\/\.\.\/packages\/shared\/src\/problemReports";/);
    assert.ok(!/export (function|const|type|interface) /.test(web), "no duplicated definitions in the web copy");
  });
});

describe("Reportar problema form", () => {
  it("renders the fields, the problem types (no «Pago» in free mode), limits, and a hidden honeypot", () => {
    const html = render(createElement(ReportProblemFormView, formProps()));
    assert.match(html, /role="dialog"/);
    assert.match(html, /aria-modal="true"/);
    assert.match(html, /Reportar un problema/);
    for (const label of ["Error en la página", "Problema con una cita", "Perfil de un médico", "Otro"]) {
      assert.ok(html.includes(`>${label}</option>`), label);
    }
    assert.ok(!html.includes(">Pago</option>"), "free mode: no Pago type (QA I-09)");
    assert.match(html, /<select[^>]*name="type"[^>]*required/);
    assert.match(html, /<textarea[^>]*name="description"[^>]*required[^>]*minLength="10"[^>]*maxLength="2000"/i);
    assert.match(html, /<input[^>]*type="email"[^>]*name="contactEmail"/);
    assert.match(html, /class="report-hp" aria-hidden="true"/);
    assert.match(html, /<input[^>]*name="website"[^>]*tabindex="-1"/i);
    assert.match(html, /Página: https:\/\/www\.doctoresrd\.com\/doctors\/doc-1/);
    assert.match(html, /Enviar reporte/);
  });

  it("shows errors, busy state and the Spanish success message", () => {
    const err = render(createElement(ReportProblemFormView, formProps({ error: "Describe el problema (mínimo 10 caracteres)." })));
    assert.match(err, /role="alert"/);
    assert.match(err, /mínimo 10 caracteres/);
    const busy = render(createElement(ReportProblemFormView, formProps({ busy: true })));
    assert.match(busy, /Enviando…/);
    const done = render(createElement(ReportProblemFormView, formProps({ success: true })));
    assert.match(done, /Gracias, recibimos tu reporte\./);
    assert.ok(!done.includes("<form"));
  });

  it("prefills the contact email from the doctor session", () => {
    const html = render(createElement(ReportProblemFormView, formProps({ draft: emptyReportDraft("dra@example.com") })));
    assert.match(html, /value="dra@example.com"/);
    const storage = { getItem: (k: string) => (k === "doctoresrd-doctor" ? JSON.stringify({ email: "dra@example.com" }) : null) };
    assert.equal(readLoggedInContactEmail(storage), "dra@example.com");
    assert.equal(readLoggedInContactEmail({ getItem: () => "{bad json" }), "");
    assert.equal(readLoggedInContactEmail(null), "");
  });

  it("builds the payload with page URL + user agent and validates client-side", () => {
    const ctx = { pageUrl: "https://www.doctoresrd.com/doctor", userAgent: "UA/1.0" };
    const missingType = buildReportPayload({ ...emptyReportDraft(), description: "La página no carga bien." }, ctx);
    assert.equal(missingType.ok, false);
    if (!missingType.ok) assert.equal(missingType.code, "INVALID_REPORT_TYPE");
    const short = buildReportPayload({ ...emptyReportDraft(), type: "other", description: "corto" }, ctx);
    assert.equal(short.ok, false);
    if (!short.ok) assert.equal(short.code, "DESCRIPTION_TOO_SHORT");
    const ok = buildReportPayload({ ...emptyReportDraft(" yo@example.com "), type: "payment", description: "  El pago no se procesó.  " }, ctx);
    assert.deepEqual(ok, {
      ok: true,
      body: { type: "payment", description: "El pago no se procesó.", contactEmail: "yo@example.com", pageUrl: ctx.pageUrl, userAgent: "UA/1.0" },
    });
    const bot = buildReportPayload({ ...emptyReportDraft(), type: "other", description: "spam spam spam", website: "x" }, ctx);
    assert.ok(bot.ok && bot.body.website === "x");
  });

  it("maps error codes to translated messages", () => {
    const t = (k: keyof typeof dict.es) => dict.es[k];
    assert.equal(reportErrorMessage("RATE_LIMITED", "fallback", t), dict.es.errRATE_LIMITED);
    assert.equal(reportErrorMessage("SOMETHING_ELSE", "fallback", t), "fallback");
    assert.equal(reportErrorMessage(undefined, "fallback", t), "fallback");
  });

  it("every report i18n key exists in both languages", () => {
    const keys = Object.keys(dict.es).filter((k) => k.startsWith("report") || k.startsWith("adminReport") || k === "adminTabReports");
    assert.ok(keys.length > 10);
    for (const k of keys) assert.ok((dict.en as Record<string, string>)[k], `en.${k}`);
    assert.equal(dict.es.reportProblem, "Reportar problema");
    assert.equal(dict.en.reportProblem, "Report a problem");
  });

  it("the site footer shows the Reportar problema button", () => {
    const html = render(
      createElement(
        MemoryRouter,
        null,
        createElement(ReportProblemProvider, null, createElement(Layout))
      )
    );
    assert.match(html, /<footer[\s\S]*Reportar problema[\s\S]*<\/footer>/);
    assert.match(html, /aria-haspopup="dialog"/);
    assert.match(html, /Hecho con ❤️ por <a href="https:\/\/rafaelmateo.com"[^>]*>rafaelmateo.com<\/a>/);
    assert.match(html, /Pagos procesados por HandyPay\/Stripe/);
    assert.doesNotMatch(html, /persona física|581-8823|Jardines/);
    assert.doesNotMatch(html, /made with/);
  });
});

describe("admin Reportes list", () => {
  it("shows type, description, email, page, status and a resolved toggle", () => {
    const html = render(
      createElement(AdminReportsList, {
        busyId: null,
        onToggle: noop,
        reports: [
          { id: "rep-2", type: "payment", description: "Me cobraron dos veces", contactEmail: "a@b.co", pageUrl: "https://www.doctoresrd.com/doctor", resolved: false, emailSent: false, createdAt: "2026-09-25T14:00:00.000Z" },
          { id: "rep-1", type: "other", description: "Ya está arreglado", resolved: true, resolvedAt: "2026-09-25T15:00:00.000Z", emailSent: true, createdAt: "2026-09-24T14:00:00.000Z" },
        ],
      })
    );
    assert.ok(html.indexOf("Me cobraron dos veces") < html.indexOf("Ya está arreglado"));
    assert.match(html, />Pago</);
    assert.match(html, /mailto:a@b.co/);
    assert.match(html, /href="https:\/\/www.doctoresrd.com\/doctor"/);
    assert.match(html, /Abierto/);
    assert.match(html, /Resuelto/);
    assert.equal((html.match(/type="checkbox"/g) ?? []).length, 2);
    assert.equal((html.match(/checked=""/g) ?? []).length, 1);
    const empty = render(createElement(AdminReportsList, { busyId: null, onToggle: noop, reports: [] }));
    assert.match(empty, /No hay reportes todavía/);
  });
});
