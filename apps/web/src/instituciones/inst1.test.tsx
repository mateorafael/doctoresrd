import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { institucionesEnabled } from "./flag";
import { InstRegisterPage } from "./InstRegisterPage";
import { ADENDA_V12_BULLETS, consentWithAdenda, privacyWithAdenda } from "../legal/adenda";
import { PATIENT_CONSENT_MD, PRIVACY_MD } from "../legal/texts";
import { INST_TERMS_MD } from "../legal/instituciones";

describe("Instituciones F1 (web)", () => {
  it("flag apagado por defecto", () => assert.equal(institucionesEnabled(), false));
  it("registro enlaza términos de instituciones y privacidad; sin marcadores PENDIENTE", () => {
    const html = renderToStaticMarkup(<MemoryRouter><InstRegisterPage /></MemoryRouter>);
    assert.ok(html.includes('href="/terminos-instituciones"'));
    assert.ok(html.includes('href="/privacidad"'));
    assert.ok(html.includes("RNC"));
    assert.ok(!/PENDIENTE/.test(html));
    assert.ok(!/PENDIENTE/.test(INST_TERMS_MD));
  });
  it("adenda v1.2: oculta con flags apagados; con flag, en destinatarios de privacidad y en autorizaciones del consentimiento", () => {
    assert.equal(privacyWithAdenda(PRIVACY_MD), PRIVACY_MD);
    assert.equal(consentWithAdenda(PATIENT_CONSENT_MD), PATIENT_CONSENT_MD);
    const p = privacyWithAdenda(PRIVACY_MD, true), c = consentWithAdenda(PATIENT_CONSENT_MD, true);
    for (const b of ADENDA_V12_BULLETS) {
      assert.ok(p.includes(b) && c.includes(b));
      assert.ok(p.indexOf(b) > p.indexOf("## 4.") && p.indexOf(b) < p.indexOf("## 5."));
      assert.ok(c.indexOf(b) > c.indexOf("5. **Dependientes.**") && c.indexOf(b) < c.indexOf("He leído la"));
    }
    assert.match(c, /Versión 1\.4 — 14 de diciembre de 2026/);
    assert.match(p, /Versión 1\.6 — Vigente desde 14 de diciembre de 2026/);
  });
});
