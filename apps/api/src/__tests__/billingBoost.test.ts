import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BOOST_AMOUNT_DOP,
  BOOST_DURATION_MS,
} from "@doctoresrd/shared";
import { getDoctor } from "../data/fake";
import { paymentEvents } from "../data/billingStore";
import {
  computeBoostExpiry,
  fakeBoost,
  getDoctorBillingStatus,
} from "../services/billing";
import { isBoostActive } from "../services/boostFairness";

describe("fakeBoost pricing and expiry", () => {
  it("sets boostExpiresAt to now+24h and charges RD$100", () => {
    const doc = getDoctor("doc-4");
    assert.ok(doc);
    // reset
    doc.isBoosted = false;
    doc.boostExpiresAt = null;

    // Relative to the real clock: getDoctorBillingStatus checks expiry against Date.now().
    const now = new Date(Math.floor(Date.now() / 1000) * 1000);
    const status = fakeBoost("doc-4", now);
    const expectedExpiry = computeBoostExpiry(now).toISOString();

    assert.equal(status.isBoosted, true);
    assert.equal(status.boostExpiresAt, expectedExpiry);
    assert.equal(doc.isBoosted, true);
    assert.equal(doc.boostExpiresAt, expectedExpiry);
    assert.equal(
      new Date(status.boostExpiresAt!).getTime() - now.getTime(),
      BOOST_DURATION_MS
    );

    const ev = [...paymentEvents].reverse().find((e) => e.type === "fake.boost");
    assert.ok(ev);
    const payload = ev!.payload as { amount?: number; currency?: string };
    assert.equal(payload.amount, BOOST_AMOUNT_DOP);
    assert.equal(payload.currency, "DOP");
  });

  it("billing status reports inactive after expiry", () => {
    const doc = getDoctor("doc-4");
    assert.ok(doc);
    const past = new Date("2026-09-20T12:00:00.000Z");
    doc.isBoosted = true;
    doc.boostExpiresAt = past.toISOString();

    const status = getDoctorBillingStatus("doc-4");
    assert.ok(status);
    assert.equal(status.isBoosted, false);
    assert.equal(
      isBoostActive(true, status.boostExpiresAt, new Date("2026-09-21T12:00:00.000Z")),
      false
    );
  });
});
