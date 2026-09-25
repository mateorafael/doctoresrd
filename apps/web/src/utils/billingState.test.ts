import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  billingConflictKey,
  boostUiState,
  formatRdDate,
  formatRdDateTime,
  msUntilBoostExpires,
  msUntilSubscriptionEnds,
  subscriptionRenewalNoticeKeys,
  subscriptionStatusKey,
  subscriptionUiState,
  verificationUiState,
} from "./billingState";
import { dict } from "../i18n/dict";

const now = new Date("2026-09-25T12:00:00.000Z");

describe("subscriptionUiState", () => {
  it("active cannot pay and shows a future renewal date", () => {
    const s = subscriptionUiState("active", "2026-10-25T12:00:00.000Z", now);
    assert.deepEqual(s, { kind: "active", canPay: false, renewsAt: "2026-10-25T12:00:00.000Z" });
    assert.equal(subscriptionStatusKey(s), "subscriptionActive");
  });
  it("active without a known (or with a past) renewal date hides the date", () => {
    assert.equal((subscriptionUiState("active", null, now) as { renewsAt: string | null }).renewsAt, null);
    assert.equal(
      (subscriptionUiState("active", "2026-09-01T00:00:00.000Z", now) as { renewsAt: string | null }).renewsAt,
      null
    );
  });
  it("none / past_due / canceled can pay", () => {
    for (const st of ["none", "past_due", "canceled", undefined]) {
      assert.equal(subscriptionUiState(st, null, now).canPay, true);
    }
    assert.equal(subscriptionStatusKey(subscriptionUiState("past_due", null, now)), "subscriptionStatusPastDue");
    assert.equal(subscriptionStatusKey(subscriptionUiState("canceled", null, now)), "subscriptionStatusCanceled");
    assert.equal(subscriptionStatusKey(subscriptionUiState("none", null, now)), "subscriptionStatusNone");
  });
});

describe("boostUiState", () => {
  it("active until expiry, then available again", () => {
    const active = boostUiState(true, "2026-09-25T13:30:00.000Z", now);
    assert.deepEqual(active, { kind: "active", canPay: false, expiresAt: "2026-09-25T13:30:00.000Z" });
    assert.equal(msUntilBoostExpires(active, now), 90 * 60 * 1000);
    assert.deepEqual(boostUiState(true, "2026-09-25T12:00:00.000Z", now), { kind: "available", canPay: true });
    assert.deepEqual(boostUiState(false, "2026-09-25T13:30:00.000Z", now), { kind: "available", canPay: true });
  });
  it("boosted with no expiry is active with no end date", () => {
    const s = boostUiState(true, null, now);
    assert.deepEqual(s, { kind: "active", canPay: false, expiresAt: null });
    assert.equal(msUntilBoostExpires(s, now), null);
  });
});

describe("verificationUiState", () => {
  it("only none / rejected (or lapsed) can pay", () => {
    assert.deepEqual(verificationUiState("pending", null, now), { kind: "pending", canPay: false });
    assert.deepEqual(verificationUiState("verified", "2027-09-21T00:00:00.000Z", now), {
      kind: "verified",
      canPay: false,
      verifiedUntil: "2027-09-21T00:00:00.000Z",
    });
    assert.equal(verificationUiState("verified", null, now).canPay, false);
    assert.deepEqual(verificationUiState("none", null, now), { kind: "none", canPay: true });
    assert.deepEqual(verificationUiState(undefined, null, now), { kind: "none", canPay: true });
    assert.deepEqual(verificationUiState("rejected", null, now), { kind: "rejected", canPay: true });
    assert.deepEqual(verificationUiState("verified", "2026-09-01T00:00:00.000Z", now), {
      kind: "expired",
      canPay: true,
    });
  });
});

describe("RD date formatting", () => {
  it("uses 12-hour RD time (UTC-4) regardless of the viewer's zone", () => {
    // 19:30Z = 3:30 p. m. in Santo Domingo
    const es = formatRdDateTime("2026-09-26T19:30:00.000Z", "es");
    const en = formatRdDateTime("2026-09-26T19:30:00.000Z", "en");
    assert.match(es, /^26 \S+ 2026, 3:30 p\. m\.$/);
    assert.match(en, /^Sep 26, 2026, 3:30 PM$/);
    // 02:15Z on the 27th is still the 26th, 10:15 p. m. in RD
    assert.match(formatRdDateTime("2026-09-27T02:15:00.000Z", "es"), /^26 \S+ 2026, 10:15 p\. m\.$/);
    // midnight and noon
    assert.match(formatRdDateTime("2026-09-27T04:05:00.000Z", "en"), /, 12:05 AM$/);
    assert.match(formatRdDateTime("2026-09-27T16:00:00.000Z", "en"), /, 12:00 PM$/);
    assert.equal(formatRdDate("2026-10-25T12:00:00.000Z", "en"), "Oct 25, 2026");
  });
});

describe("409 conflict messages", () => {
  it("maps every conflict code to ES and EN copy", () => {
    for (const code of [
      "SUBSCRIPTION_ALREADY_ACTIVE",
      "BOOST_ALREADY_ACTIVE",
      "VERIFICATION_ALREADY_PENDING",
      "ALREADY_VERIFIED",
    ]) {
      const key = billingConflictKey(code);
      assert.ok(key, code);
      assert.ok(dict.es[key!].length > 0);
      assert.ok(dict.en[key!].length > 0);
    }
    assert.equal(billingConflictKey("STRIPE_NOT_CONFIGURED"), null);
    assert.equal(billingConflictKey("PLAN_REQUIRED"), "errPLAN_REQUIRED");
  });

  it("renewal notice follows the plan interval (item 20)", () => {
    const none = subscriptionUiState("none", null, now);
    assert.deepEqual(subscriptionRenewalNoticeKeys(none, "monthly"), ["planAutoRenewMonthly", "planCancelAnytime"]);
    assert.deepEqual(subscriptionRenewalNoticeKeys(none, "yearly"), ["planAutoRenewYearly", "planCancelAnytime"]);
    const active = subscriptionUiState("active", "2027-01-01T00:00:00.000Z", now);
    assert.deepEqual(subscriptionRenewalNoticeKeys(active, "yearly"), ["planAutoRenewYearly"]);
    assert.equal(dict.es.planAutoRenewMonthly, "Se renueva automáticamente cada mes hasta que lo canceles.");
    assert.equal(dict.es.planAutoRenewYearly, "Se renueva automáticamente cada año hasta que lo canceles.");
  });
  it("has the state copy in both languages", () => {
    assert.equal(dict.es.subscriptionActive, "Plan activo");
    assert.equal(dict.es.verificationInReview, "En revisión");
    assert.match(dict.es.boostActiveUntil, /\{date\}/);
    assert.match(dict.en.boostActiveUntil, /\{date\}/);
    assert.match(dict.es.subscriptionRenewsOn, /\{date\}/);
  });
});

describe("canceled subscription (item 6)", () => {
  const endsAt = "2026-10-25T12:00:00.000Z";

  it("cancel-pending stays unpayable (subscribe hidden) and shows the end date", () => {
    const s = subscriptionUiState("active", null, now, { cancelAtPeriodEnd: true, endsAt });
    assert.deepEqual(s, { kind: "canceling", canPay: false, endsAt });
    assert.equal(subscriptionStatusKey(s), "subscriptionCanceledPending");
    assert.equal(msUntilSubscriptionEnds(s, now), 30 * 24 * 60 * 60 * 1000);
  });

  it("after the end date it is canceled and the subscribe button returns", () => {
    const later = new Date("2026-10-25T12:00:00.000Z");
    const s = subscriptionUiState("active", null, later, { cancelAtPeriodEnd: true, endsAt });
    assert.deepEqual(s, { kind: "canceled", canPay: true });
    assert.equal(msUntilSubscriptionEnds(s, later), null);
    assert.deepEqual(subscriptionUiState("canceled", null, later), { kind: "canceled", canPay: true });
  });

  it("cancel-pending with no known date has no timer", () => {
    const s = subscriptionUiState("active", null, now, { cancelAtPeriodEnd: true, endsAt: null });
    assert.deepEqual(s, { kind: "canceling", canPay: false, endsAt: null });
    assert.equal(msUntilSubscriptionEnds(s, now), null);
  });

  it("not canceled keeps the active + renewal state", () => {
    const s = subscriptionUiState("active", endsAt, now, { cancelAtPeriodEnd: false, endsAt: null });
    assert.equal(s.kind, "active");
    assert.equal(msUntilSubscriptionEnds(s, now), null);
  });

  it("maps the cancel/reactivate 409 codes and has the copy in ES and EN", () => {
    for (const code of [
      "SUBSCRIPTION_NOT_ACTIVE",
      "SUBSCRIPTION_ALREADY_CANCELED",
      "SUBSCRIPTION_NOT_CANCELED",
      "NO_STRIPE_SUBSCRIPTION",
    ]) {
      const key = billingConflictKey(code);
      assert.ok(key, code);
      assert.ok(dict.es[key!].length > 0);
      assert.ok(dict.en[key!].length > 0);
    }
    assert.equal(dict.es.cancelSubscription, "Cancelar plan");
    assert.equal(dict.es.reactivateSubscription, "Reactivar");
    assert.equal(dict.es.subscriptionCanceledPending, "Plan cancelado");
    assert.match(dict.es.subscriptionActiveUntil, /^activo hasta .*\{date\}$/);
    assert.match(dict.es.cancelSubscriptionConfirmBody, /No se te cobrará más/);
    assert.match(dict.es.cancelSubscriptionConfirmBody, /\{date\}/);
    assert.match(dict.es.cancelSubscriptionConfirmBody, /búsquedas/);
    assert.match(dict.en.cancelSubscriptionConfirmBody, /\{date\}/);
  });
});
