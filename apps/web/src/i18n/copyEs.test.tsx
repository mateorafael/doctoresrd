/**
 * QA copy review (Oct 9, 2026): Spanish UI must not leak English or developer
 * leftovers ("(stub)", "slots", "Login", "Email") and must use one term per concept.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "./context";
import { dict } from "./dict";
import { TermsPage } from "../pages/TermsPage";
import { PrivacyPage } from "../pages/PrivacyPage";
import { ACCESS_ACTION_LABELS } from "../components/AccessLog";

/** Strings that are only shown in local dev / demo data mode, never in production. */
const DEV_ONLY = new Set(["demoHint"]);
const LEFTOVER = /\(stub\)|\bstub\b|\bslots?\b|\bfake\b|\blorem\b/i;
const LEFTOVER_CASED = /\bLogin\b|\bLog in\b|\bE-?mail\b|\bTODO\b/;
/** Ignore {placeholders} and URLs such as doctoresrd.com/login. */
const visible = (v: string) => v.replace(/\{[^}]+\}/g, "").replace(/\S+\.(com|do|org)\S*/g, "");

describe("Spanish copy (QA P12-07)", () => {
  it("no developer leftovers or English words in the Spanish dictionary", () => {
    const es = dict.es as Record<string, string>;
    const hits = Object.entries(es).filter(([k, v]) => !DEV_ONLY.has(k) && typeof v === "string" && (LEFTOVER.test(visible(v)) || LEFTOVER_CASED.test(visible(v))));
    assert.deepEqual(hits, []);
  });

  it("nav, profile save and empty-week messages read naturally", () => {
    assert.equal(dict.es.navDoctor, "Iniciar sesión");
    assert.equal(dict.es.navMainLabel, "Principal");
    assert.equal(dict.es.profileSaved, "Perfil guardado.");
    assert.doesNotMatch(dict.es.noSlotsHere, /genera|portal/);
    assert.match(dict.es.langToggleLabel, /^EN\b/, "accessible name contains the visible text (WCAG 2.5.3)");
    assert.match(dict.en.langToggleLabel, /^ES\b/);
  });

  it("one term per concept: correo (not email), Política de privacidad, código de recuperación", () => {
    for (const k of ["reportContactEmail", "errINVALID_CONTACT_EMAIL", "adminReportEmail", "adminReportEmailSent", "adminReportEmailNotSent"] as const) {
      assert.match(dict.es[k], /[Cc]orreo/, k);
    }
    assert.equal(dict.es.privacyPolicy, "Política de privacidad");
    assert.equal(ACCESS_ACTION_LABELS["patient.recovery_code"].es, "Generó un código de recuperación");
  });

  it("free mode: facility signup does not talk about billing", () => {
    assert.doesNotMatch(dict.es.perLocationNoteFree, /factur|pag|cobr/i);
    assert.doesNotMatch(dict.en.perLocationNoteFree, /bill|pay|charge/i);
  });

  it("legal pages: no double period after S.R.L., the forgot-password link is named as in the UI, no cancel link promised in emails", () => {
    for (const page of [TermsPage, PrivacyPage]) {
      const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(I18nProvider, null, createElement(page))))
        .replace(/<[^>]+>/g, "")
        .replace(/\s+/g, " ");
      assert.doesNotMatch(html, /S\.R\.L\.\./);
      assert.doesNotMatch(html, /Olvidé mi contraseña/);
      assert.doesNotMatch(html, /enlace del correo/);
    }
  });
});
