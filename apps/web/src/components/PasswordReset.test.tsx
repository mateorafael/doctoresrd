/** "Olvidé mi contraseña" (all roles) + admin reset UI for patients / pharmacies / labs. */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../i18n/context";
import { emrDictEn, emrDictEs } from "../i18n/emrDict";
import type { AdminFacilityRow } from "../utils/emr";
import { ForgotPasswordForm } from "./ForgotPasswordForm";
import { AdminAccountResetPanel, AdminResetResult, describeAdminReset, sendAdminAccountReset } from "./AdminAccountResetPanel";
import { AdminFacilitiesList } from "./AdminFacilitiesPanel";
import { emrApi } from "../api/emr";

const wrap = (el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(I18nProvider, null, el)));

describe("ForgotPasswordForm", () => {
  it("renders an email field, the 1-hour hint and a back button", () => {
    const html = wrap(createElement(ForgotPasswordForm, { accountType: "pharmacy", initialEmail: "a@example.com", onBack: () => {} }));
    assert.ok(html.includes('data-testid="forgot-password"'));
    assert.ok(html.includes(emrDictEs.forgotTitle));
    assert.match(html, /type="email"/);
    assert.match(html, /value="a@example\.com"/);
    assert.ok(html.includes("1 hora"));
    assert.ok(html.includes(emrDictEs.forgotSubmit));
    assert.ok(html.includes(emrDictEs.forgotBack));
  });

  it("generic copy never says whether the account exists", () => {
    assert.match(emrDictEs.forgotSent, /^Si existe una cuenta/);
    assert.match(emrDictEn.forgotSent, /^If an account exists/);
  });
});

describe("admin account reset", () => {
  const realReset = emrApi.adminAccountPasswordReset;
  afterEach(() => {
    emrApi.adminAccountPasswordReset = realReset;
  });

  it("panel offers patient, doctor, pharmacy and laboratory", () => {
    const html = wrap(createElement(AdminAccountResetPanel, { token: "t", onAuthError: () => {} }));
    for (const v of ["patient", "doctor", "pharmacy", "laboratory"]) assert.match(html, new RegExp(`<option value="${v}"`));
    assert.ok(html.includes(emrDictEs.adminAccountResetTitle));
  });

  it("describes emailed vs. link outcomes", () => {
    assert.deepEqual(describeAdminReset({ emailed: true, emailTo: "a***@example.com" }), { kind: "emailed", emailTo: "a***@example.com" });
    // The link is never shown, even if an old API still sent one.
    assert.deepEqual(describeAdminReset({ emailed: false, reason: "send_failed", resetUrl: "https://x/r" } as never), { kind: "not_sent", reason: "send_failed" });
    const emailed = wrap(createElement(AdminResetResult, { outcome: { kind: "emailed", emailTo: "a***@example.com" } }));
    assert.ok(emailed.includes("a***@example.com"));
    const notSent = wrap(createElement(AdminResetResult, { outcome: { kind: "not_sent", reason: "not_configured" } }));
    assert.ok(notSent.includes("No se pudo enviar el correo"));
    assert.ok(!notSent.includes("http"));
    const noEmail = wrap(createElement(AdminResetResult, { outcome: { kind: "not_sent", reason: "invalid_recipient" } }));
    assert.ok(noEmail.includes("no tiene un correo válido"));
  });

  it("maps API errors (404 → not found, 401 → auth)", async () => {
    const { ApiError } = await import("../api/client");
    let calls: unknown[] = [];
    emrApi.adminAccountPasswordReset = (async (...args: unknown[]) => {
      calls = args;
      throw new ApiError(404, { error: "Cuenta no encontrada", code: "ACCOUNT_NOT_FOUND" });
    }) as typeof emrApi.adminAccountPasswordReset;
    const r = await sendAdminAccountReset("tok", "laboratory", "lab@example.com", "NF", "ERR");
    assert.deepEqual(r, { kind: "error", message: "NF" });
    assert.deepEqual(calls, ["tok", "laboratory", "lab@example.com"]);
    emrApi.adminAccountPasswordReset = (async () => {
      throw new ApiError(401, { error: "no" });
    }) as typeof emrApi.adminAccountPasswordReset;
    assert.equal(await sendAdminAccountReset("tok", "patient", "p@example.com", "NF", "ERR"), "auth");
  });

  it("doctors go through the same call", async () => {
    let calls: unknown[] = [];
    emrApi.adminAccountPasswordReset = (async (...args: unknown[]) => {
      calls = args;
      return { ok: true, emailed: true, emailTo: "d***@example.com" };
    }) as typeof emrApi.adminAccountPasswordReset;
    assert.deepEqual(await sendAdminAccountReset("tok", "doctor", "dr@example.com", "NF", "ERR"), { kind: "emailed", emailTo: "d***@example.com" });
    assert.deepEqual(calls, ["tok", "doctor", "dr@example.com"]);
  });

  it("facility rows get a 'send password link' button when enabled", () => {
    const row: AdminFacilityRow = {
      id: "fac-1", kind: "pharmacy", name: "Farmacia Prueba", email: "f@example.com", address: "C/ 1", city: null, phone: "809",
      rnc: null, rncFormatted: null, rncKind: null, registroMercantil: null, licenseNumber: null, verificationStatus: "verified",
      verificationNote: null, verifiedAt: null, verifiedBy: null, licenseVerifiedUntil: null, licenseExpired: false,
      subscriptionStatus: "none", canApprove: false, createdAt: "2026-10-01T12:00:00.000Z",
    };
    const props = { rows: [row], busyId: null, onApprove: () => {}, onReject: () => {} };
    assert.ok(!wrap(createElement(AdminFacilitiesList, props)).includes(emrDictEs.adminFacilitySendReset));
    assert.ok(wrap(createElement(AdminFacilitiesList, { ...props, onSendReset: () => {} })).includes(emrDictEs.adminFacilitySendReset));
  });
});
