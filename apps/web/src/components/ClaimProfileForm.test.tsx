import assert from "node:assert/strict";
import { it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ClaimProfileForm } from "./ClaimProfileForm";
import { I18nProvider } from "../i18n/context";
import { emrApi, termsConsent } from "../api/emr";
import { dict } from "../i18n/dict";

it("claim API carries the opaque owner proof through resume, completion and explicit release", async () => {
  const previous = globalThis.fetch, requests: Array<{ url: string; body: any }> = [], proof = "a".repeat(64);
  globalThis.fetch = (async (url, init) => {
    requests.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify(String(url).endsWith("/verify") ? { ok: true, purpose: "claim", reservationToken: proof, expiresAt: "2099-01-01T00:00:00Z" } : { ok: true }), { headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  try {
    const reservation = await emrApi.patientClaimVerify("40299999999", "ABCDE23456");
    assert.equal(reservation.reservationToken, proof);
    await emrApi.patientClaimVerify("40299999999", "ABCDE23456", proof);
    await emrApi.patientClaim({ cedula: "40299999999", code: "ABCDE23456", email: "adult@example.com", password: "Clave-larga-2026", reservationToken: proof, ...termsConsent() });
    await emrApi.patientClaimRelease("40299999999", proof);
    assert.equal(requests[1].body.reservationToken, proof);
    assert.equal(requests[2].body.reservationToken, proof);
    assert.ok(requests[3].url.endsWith("/claim/release")); assert.equal(requests[3].body.reservationToken, proof);
  } finally { globalThis.fetch = previous; }
});
it("claim form and adult handoff copy do not promise an automatic guardian cutoff", () => {
  const html = renderToStaticMarkup(createElement(I18nProvider, null, createElement(ClaimProfileForm, { mode: "recovery", onDone: () => {}, onCancel: () => {} })));
  assert.match(html, /claim-form/); assert.match(html, /one-time-code/);
  assert.match(dict.es.dependentsMigrateHelp, /acceso del tutor se conservan hasta/);
  assert.match(dict.en.dependentsMigrateHelp, /guardian access stay until/);
});
