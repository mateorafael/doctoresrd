/** Doctor-created "no reclamado" profiles: create form, recovery-code panel, patient claim / recovery form. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../i18n/context";
import { cedulaCheckDigitOk, formatRecoveryCode, normalizeRecoveryCode } from "../utils/emr";
import { ClaimProfileForm } from "./ClaimProfileForm";
import { CreatePatientForm } from "./CreatePatientForm";
import { RecoveryCodePanel } from "./RecoveryCodePanel";

const wrap = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(I18nProvider, null, el));

describe("CreatePatientForm (doctor, cédula not found)", () => {
  it("cédula prefilled, name, date of birth, required phone, optional photo, then Revisar (no email / password)", () => {
    const html = wrap(createElement(CreatePatientForm, { token: "t", initialCedula: "402-1111111-1", onCreated: () => {}, onCancel: () => {} }));
    assert.ok(html.includes("Crear perfil del paciente"));
    assert.ok(html.includes('value="402-1111111-1"'));
    assert.ok(html.includes("Nombre completo del paciente"));
    assert.ok(html.includes("Fecha de nacimiento"));
    assert.ok(html.includes('type="date"'));
    assert.ok(!html.includes("Teléfono (opcional)"), "phone is one of the basics (required)");
    assert.match(html, /Teléfono<input type="tel"[^>]*required/);
    assert.ok(html.includes("Foto (opcional)"));
    assert.match(html, /<input type="file" accept="image\/jpeg,image\/png,image\/webp"/);
    assert.ok(html.includes(">Revisar<"));
    assert.ok(!/type="email"|type="password"/.test(html), "no email / password for the doctor to fill in");
  });

  it("check digit helper (JCE)", () => {
    assert.ok(cedulaCheckDigitOk("40211111113"));
    assert.ok(!cedulaCheckDigitOk("40211111114"));
  });
});

describe("RecoveryCodePanel (doctor)", () => {
  it("shows 'No reclamado' for unclaimed profiles and the generate button (no code until clicked)", () => {
    const html = wrap(createElement(RecoveryCodePanel, { token: "t", patientId: "pat-9", claimed: false }));
    assert.ok(html.includes("No reclamado"));
    assert.ok(html.includes("Generar código de recuperación"));
    assert.ok(!html.includes("recovery-slip"));
    const claimed = wrap(createElement(RecoveryCodePanel, { token: "t", patientId: "pat-9", claimed: true }));
    assert.ok(!claimed.includes("No reclamado"));
    assert.ok(claimed.includes("Generar código de recuperación"));
  });

  it("codes are formatted XXXXX-XXXXX and typed in any case / spacing", () => {
    assert.equal(formatRecoveryCode("ABCDE23456"), "ABCDE-23456");
    assert.equal(normalizeRecoveryCode("abcde 23456"), "ABCDE23456");
  });
});

describe("ClaimProfileForm (patient)", () => {
  it("sign-up: only 'Esta cédula ya tiene un perfil', then asks for the code (email/password come after)", () => {
    const html = wrap(createElement(ClaimProfileForm, { mode: "signup", initialCedula: "40211111116", onDone: () => {}, onCancel: () => {} }));
    assert.ok(html.includes("Esta cédula ya tiene un perfil."));
    assert.ok(html.includes("Código"));
    assert.ok(html.includes('placeholder="XXXXX-XXXXX"'));
    assert.ok(!html.includes('type="password"'), "no password field before a valid code");
    assert.ok(!/reclamad|creado por/i.test(html.replace("No reclamado", "")), "nothing else about the profile is revealed");
  });

  it("recovery: asks for cédula + code", () => {
    const html = wrap(createElement(ClaimProfileForm, { mode: "recovery", onDone: () => {}, onCancel: () => {} }));
    assert.ok(html.includes("Recuperar cuenta con código"));
    assert.ok(html.includes('placeholder="001-1234567-8"'));
    assert.ok(html.includes('placeholder="XXXXX-XXXXX"'));
  });
});
