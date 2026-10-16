/** Términos de uso (/terminos), sign-up checkbox and the re-accept gate. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../i18n/context";
import { TermsPage } from "../pages/TermsPage";
import { TermsCheckbox } from "./TermsCheckbox";
import { TermsGateView } from "./TermsGate";
import { LEGAL_VERSION, needsTermsAcceptance } from "../utils/legal";
import { termsConsent } from "../api/emr";

const wrap = (el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(I18nProvider, null, el)));
const src = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("Términos de uso", () => {
  const html = wrap(createElement(TermsPage));
  const t = text(html);

  it("names the operator, version and that the platform is not a medical provider", () => {
    assert.match(html, /<h1>Términos de uso<\/h1>/);
    assert.ok(t.includes("Mateo & Co., S.R.L."));
    assert.ok(html.includes(`>${LEGAL_VERSION}<`));
    assert.ok(t.includes("DoctoresRD es una plataforma tecnológica. No presta servicios médicos"));
    assert.ok(t.includes("9-1-1"));
  });

  it("covers accounts, verification, records/prescriptions, free mode, liability and DR law", () => {
    for (const s of [
      "Cuentas y responsabilidades del usuario",
      "exequátur",
      "MISPAS",
      "Las recetas solo pueden emitirlas médicos verificados",
      "Por ahora DoctoresRD es gratis",
      "limitación de responsabilidad",
      "Ley núm. 172-13",
      "Ley núm. 126-02",
      "Ley núm. 358-05",
      "leyes de la República Dominicana",
    ]) {
      assert.ok(t.toLowerCase().includes(s.toLowerCase()), s);
    }
    assert.match(html, /href="\/privacidad"/);
  });

  it("shows the operator's domicilio and never publishes an RNC number", () => {
    const addr = "Los Jardines Metropolitanos, Callejón 10, Casa 9, Santiago, República Dominicana";
    assert.ok(t.includes(`con domicilio en ${addr}`));
    assert.ok(t.includes("RNC: disponible a solicitud"));
    assert.ok(t.includes("se proporciona cuando sea solicitado"));
    assert.doesNotMatch(t, /RNC:?\s*[\d-]{5,}/);
    assert.doesNotMatch(t, /\d{3}-?\d{5}-?\d/);
  });

  it("is routed at /terminos and linked in the footer next to Privacidad", () => {
    // Prerendered public route (static HTML with its own title/canonical, listed in the sitemap).
    assert.match(src("../seo/routes.tsx"), /path="terminos" element={<TermsRoute \/>}/);
    assert.match(src("../seo/content.ts"), /canonical: "\/terminos"/);
    assert.match(readFileSync(new URL("../../scripts/prerender.mjs", import.meta.url), "utf8"), /addPage\("\/terminos"/);
    const layout = src("./Layout.tsx");
    assert.match(layout, /to="\/privacidad"/);
    assert.match(layout, /to="\/terminos"/);
    assert.match(layout, /<TermsGate /);
  });
});

describe("Checkbox «Acepto los Términos de uso y la Política de privacidad»", () => {
  it("is unchecked by default, required and links both documents", () => {
    const html = wrap(createElement(TermsCheckbox, { checked: false, onChange: () => {} }));
    assert.ok(text(html).includes("Acepto los Términos de uso y la Política de privacidad"));
    assert.match(html, /<input type="checkbox" required=""/);
    assert.doesNotMatch(html, /checked=""/);
    assert.match(html, /href="\/terminos"/);
    assert.match(html, /href="\/privacidad"/);
  });

  it("is on every account-creation path and the consent is sent to the API", () => {
    assert.deepEqual(termsConsent(), { acceptTerms: true, termsVersion: LEGAL_VERSION });
    const login = src("../pages/LoginPage.tsx");
    assert.match(login, /register && <TermsCheckbox checked={acceptTerms}/);
    assert.equal((login.match(/\.\.\.termsConsent\(\)/g) ?? []).length, 2, "paciente + farmacia/laboratorio");
    const claim = src("./ClaimProfileForm.tsx");
    assert.match(claim, /<TermsCheckbox checked={acceptTerms}/);
    assert.match(claim, /patientClaim\(\{ cedula, code, email, password, \.\.\.termsConsent\(\) \}\)/);
    const doctor = src("../pages/DoctorAreaPage.tsx");
    assert.match(doctor, /mode === "register" && <TermsCheckbox checked={regAcceptTerms}/);
    assert.match(src("../api/client.ts"), /acceptTerms: true, termsVersion: LEGAL_VERSION/);
  });
});

describe("Legal texts cover the newer features (2026-10-17)", () => {
  const t = text(wrap(createElement(TermsPage)));
  it("terms: WhatsApp, insurance, dependents, lab orders, dental notes, code suggestions, reviews, admin", () => {
    for (const s of [
      "WhatsApp del médico",
      "seguro médico",
      "Dependientes (menores de 18 años)",
      "órdenes de laboratorio",
      "notas dentales",
      "sin inteligencia artificial",
      "Organización Mundial de la Salud y la Organización Panamericana de la Salud",
      "«María P.»",
      "registro de auditoría",
      "17 de octubre de 2026",
    ]) assert.ok(t.includes(s), s);
  });
  it("version was bumped so everyone re-accepts", () => {
    assert.equal(LEGAL_VERSION, "2026-10-17");
    assert.ok(!text(wrap(createElement(TermsPage))).includes("Ministerio de Sanidad"));
  });
  it("the gate never blocks the legal pages or /login", () => {
    const g = src("./TermsGate.tsx");
    assert.match(g, /EXEMPT_PATHS = \["\/terminos", "\/privacidad", "\/login"\]/);
  });
});

describe("Re-accept gate", () => {
  it("version helper: missing or old version needs acceptance", () => {
    assert.equal(needsTermsAcceptance(null), true);
    assert.equal(needsTermsAcceptance("2000-01-01"), true);
    assert.equal(needsTermsAcceptance(LEGAL_VERSION), false);
  });

  it("modal: title, unchecked checkbox, accept disabled until checked, sign-out", () => {
    const html = wrap(createElement(TermsGateView, { onAccept: () => {}, onLogout: () => {}, busy: false, error: null }));
    assert.match(html, /role="dialog"/);
    assert.ok(text(html).includes("Actualizamos los Términos de uso y la Política de privacidad"));
    assert.doesNotMatch(html, /checked=""/);
    assert.match(html, /<button type="submit" class="btn btn-primary" disabled="">Aceptar y continuar<\/button>/);
    assert.ok(text(html).includes("Cerrar sesión"));
  });
});
