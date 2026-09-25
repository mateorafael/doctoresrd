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
  "Se renueva automáticamente cada mes hasta que lo canceles. Puedes cancelarlo cuando quieras desde esta página.";
const SUB_EN =
  "Renews automatically every month until you cancel it. You can cancel anytime from this page.";
const SUB_SHORT_ES = "Se renueva automáticamente cada mes hasta que lo canceles.";
const SUB_SHORT_EN = "Renews automatically every month until you cancel it.";
const SUB_YEAR_ES =
  "Se renueva automáticamente cada año hasta que lo canceles. Puedes cancelarlo cuando quieras desde esta página.";
const SUB_YEAR_SHORT_EN = "Renews automatically every year until you cancel it.";

describe("SubscriptionRenewalNotice (items 7 + 20)", () => {
  it("yearly plan says it renews every year", () => {
    const none = subscriptionUiState("none", null, now);
    assert.equal(
      text(createElement(SubscriptionRenewalNotice, { state: none, t: tFor("es"), plan: "yearly" })),
      SUB_YEAR_ES
    );
    const active = subscriptionUiState("active", "2027-09-25T12:00:00.000Z", now);
    assert.equal(
      text(createElement(SubscriptionRenewalNotice, { state: active, t: tFor("en"), plan: "yearly" })),
      SUB_YEAR_SHORT_EN
    );
  });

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

describe("VerificationPaymentNotice (item 20: included in the plan)", () => {
  const INCLUDED_ES = "Sin costo adicional: la verificación del exequátur está incluida en tu plan.";
  const INCLUDED_EN = "No extra cost: exequátur verification is included in your plan.";

  for (const [status, until] of [
    ["none", null],
    ["rejected", null],
    ["verified", "2026-09-01T00:00:00.000Z"], // expired
  ] as const) {
    it(`(re)submitting (${status}${until ? ", expired" : ""}) says it's included in the plan`, () => {
      const state = verificationUiState(status, until, now);
      assert.equal(state.canPay, true);
      assert.equal(text(createElement(VerificationPaymentNotice, { state, t: tFor("es") })), INCLUDED_ES);
      assert.equal(text(createElement(VerificationPaymentNotice, { state, t: tFor("en") })), INCLUDED_EN);
    });
  }

  it("verified says it's included and can be resubmitted at no cost", () => {
    const state = verificationUiState("verified", "2027-09-25T12:00:00.000Z", now);
    assert.equal(
      text(createElement(VerificationPaymentNotice, { state, t: tFor("es") })),
      "Incluida en tu plan. Si vence, podrás enviarla de nuevo sin costo."
    );
  });

  it("pending (in review) shows nothing extra", () => {
    const state = verificationUiState("pending", null, now);
    assert.equal(renderToStaticMarkup(createElement(VerificationPaymentNotice, { state, t: tFor("es") })), "");
  });

  it("no verification copy asks for a separate RD$500 payment anymore", () => {
    for (const lang of ["es", "en"] as const) {
      const d = dict[lang];
      const all = [
        d.verificationOneTimeNotice,
        d.verificationNoAutoRenewNotice,
        d.verificationInReviewHint,
        d.submitVerification,
        d.exequaturFee,
      ].join(" ");
      assert.doesNotMatch(all, /RD\$500|pagar RD|pay RD/i);
    }
  });
});

describe("item 20 prices in the copy", () => {
  it("boost button: RD$500 por 3 días · Pago único", () => {
    assert.equal(dict.es.buyBoost, "RD$500 por 3 días · Pago único");
    assert.equal(dict.en.buyBoost, "RD$500 for 3 days · One-time payment");
  });

  it("plan prices: RD$500/mes and RD$5,400/año; no RD$200 anywhere", () => {
    assert.equal(dict.es.planMonthlyPrice, "RD$500/mes");
    assert.equal(dict.es.planYearlyPrice, "RD$5,400/año");
    assert.equal(dict.es.planPayYearly, "Pagar RD$5,400 y activar");
    for (const lang of ["es", "en"] as const) {
      const all = Object.values(dict[lang]).join(" ");
      assert.doesNotMatch(all, /RD\$200|RD\$100\b|24 horas|24 hours/);
    }
  });

  it("inactive banner text", () => {
    assert.equal(dict.es.inactiveBannerTitle, "Inactivo: activa tu plan");
    assert.equal(dict.es.profileUnavailableTitle, "Perfil no disponible");
  });
});
