import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { dict, type DictKey, type Lang } from "../i18n/dict";
import {
  boostUiState,
  subscriptionUiState,
  verificationUiState,
} from "../utils/billingState";
import {
  BoostPaymentNotice,
  SubscriptionRenewalNotice,
  VerificationPaymentNotice,
} from "./BillingNotices";

const now = new Date("2026-09-25T12:00:00.000Z");
const tFor = (lang: Lang) => (key: DictKey) => dict[lang][key];

/** Rendered text (tags stripped, entities decoded) of an element, or "" when it renders nothing. */
function text(el: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(el)
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&");
}

const SUB_ES =
  "La suscripción de RD$200 se cobra automáticamente cada mes hasta que la canceles. Puedes cancelarla cuando quieras desde esta página.";
const SUB_EN =
  "The RD$200 subscription is charged automatically every month until you cancel it. You can cancel anytime from this page.";
const SUB_SHORT_ES =
  "Se cobra automáticamente RD$200 cada mes hasta que la canceles. Puedes cancelarla cuando quieras.";
const SUB_SHORT_EN = "RD$200 is charged automatically every month until you cancel. You can cancel anytime.";

describe("SubscriptionRenewalNotice (item 7)", () => {
  for (const status of [null, "none", "past_due", "canceled"]) {
    it(`before paying (${status ?? "no status"}) shows the full auto-renew notice beside the subscribe button`, () => {
      const state = subscriptionUiState(status, null, now);
      assert.equal(state.canPay, true);
      const es = renderToStaticMarkup(createElement(SubscriptionRenewalNotice, { state, t: tFor("es") }));
      assert.match(es, /class="billing-renew-notice"/);
      assert.equal(text(createElement(SubscriptionRenewalNotice, { state, t: tFor("es") })), SUB_ES);
      assert.equal(text(createElement(SubscriptionRenewalNotice, { state, t: tFor("en") })), SUB_EN);
    });
  }

  it("a subscription that lapsed after canceling shows the full notice again before re-subscribing", () => {
    const state = subscriptionUiState("active", null, now, {
      cancelAtPeriodEnd: true,
      endsAt: "2026-09-01T00:00:00.000Z",
    });
    assert.equal(state.kind, "canceled");
    assert.equal(text(createElement(SubscriptionRenewalNotice, { state, t: tFor("es") })), SUB_ES);
  });

  it("active shows the small reminder under the status", () => {
    const state = subscriptionUiState("active", "2026-10-25T12:00:00.000Z", now);
    const html = renderToStaticMarkup(createElement(SubscriptionRenewalNotice, { state, t: tFor("es") }));
    assert.match(html, /class="muted small billing-notice-small"/);
    assert.equal(text(createElement(SubscriptionRenewalNotice, { state, t: tFor("es") })), SUB_SHORT_ES);
    assert.equal(text(createElement(SubscriptionRenewalNotice, { state, t: tFor("en") })), SUB_SHORT_EN);
  });

  it("canceling (no more charges) shows no auto-renew notice", () => {
    const state = subscriptionUiState("active", null, now, {
      cancelAtPeriodEnd: true,
      endsAt: "2026-10-25T12:00:00.000Z",
    });
    assert.equal(state.kind, "canceling");
    assert.equal(renderToStaticMarkup(createElement(SubscriptionRenewalNotice, { state, t: tFor("es") })), "");
  });
});

describe("BoostPaymentNotice (item 7)", () => {
  it("next to the buy button: one-time payment, does not renew", () => {
    const state = boostUiState(false, null, now);
    assert.equal(text(createElement(BoostPaymentNotice, { state, t: tFor("es") })), "Pago único, no se renueva.");
    assert.equal(text(createElement(BoostPaymentNotice, { state, t: tFor("en") })), "One-time payment, does not renew.");
  });

  it("an expired boost can be bought again and shows the same one-time notice", () => {
    const state = boostUiState(true, "2026-09-24T12:00:00.000Z", now);
    assert.equal(state.kind, "available");
    assert.equal(text(createElement(BoostPaymentNotice, { state, t: tFor("es") })), "Pago único, no se renueva.");
  });

  it("hidden while a boost is active (no buy button)", () => {
    const state = boostUiState(true, "2026-09-26T12:00:00.000Z", now);
    assert.equal(renderToStaticMarkup(createElement(BoostPaymentNotice, { state, t: tFor("es") })), "");
  });

  it("the boost copy never calls it monthly or daily", () => {
    for (const lang of ["es", "en"] as const) {
      const all = [dict[lang].boostOneTimeNotice, dict[lang].buyBoost, dict[lang].boostHint].join(" ");
      assert.doesNotMatch(all, /cada mes|mensual|\/día|every month|monthly|\/day/i);
    }
  });
});

describe("VerificationPaymentNotice (item 7)", () => {
  const ONE_TIME_ES =
    "Pago único de RD$500, no se renueva automáticamente. La verificación dura un año desde que la aprobamos; cuando venza, podrás renovarla pagando de nuevo.";
  const ONE_TIME_EN =
    "One-time payment of RD$500, does not renew automatically. Verification lasts one year from approval; when it expires, you can renew it by paying again.";

  for (const [status, until] of [
    ["none", null],
    ["rejected", null],
    ["verified", "2026-09-01T00:00:00.000Z"], // expired
  ] as const) {
    it(`before paying (${status}${until ? ", expired" : ""}) says it is a one-time payment that does not auto-renew`, () => {
      const state = verificationUiState(status, until, now);
      assert.equal(state.canPay, true);
      assert.equal(text(createElement(VerificationPaymentNotice, { state, t: tFor("es") })), ONE_TIME_ES);
      assert.equal(text(createElement(VerificationPaymentNotice, { state, t: tFor("en") })), ONE_TIME_EN);
    });
  }

  it("verified says it does not renew automatically", () => {
    const state = verificationUiState("verified", "2027-09-25T12:00:00.000Z", now);
    assert.equal(
      text(createElement(VerificationPaymentNotice, { state, t: tFor("es") })),
      "No se renueva automáticamente. Cuando venza, podrás renovarla pagando de nuevo."
    );
    assert.equal(
      text(createElement(VerificationPaymentNotice, { state, t: tFor("en") })),
      "Does not renew automatically. When it expires, you can renew it by paying again."
    );
  });

  it("pending (already paid, in review) shows nothing extra", () => {
    const state = verificationUiState("pending", null, now);
    assert.equal(renderToStaticMarkup(createElement(VerificationPaymentNotice, { state, t: tFor("es") })), "");
  });
});
