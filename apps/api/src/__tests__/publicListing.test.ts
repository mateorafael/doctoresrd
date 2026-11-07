import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { doctors, isPubliclyListed, toSummary } from "../data/fake";

describe("isPubliclyListed", () => {
  it("requires a current verification and active subscription", () => {
    assert.equal(isPubliclyListed({ subscriptionStatus: "active", verificationStatus: "verified" }), true);
    assert.equal(isPubliclyListed({ subscriptionStatus: "none" }), false);
    assert.equal(isPubliclyListed({ subscriptionStatus: "past_due" }), false);
    assert.equal(isPubliclyListed({ subscriptionStatus: "canceled" }), false);
  });

  it("seed keeps some active public doctors and some non-subscribed", () => {
    const publicOnes = doctors.filter(isPubliclyListed);
    const privateOnes = doctors.filter((d) => !isPubliclyListed(d));
    assert.ok(publicOnes.length >= 1, "expected some active subscribed demo doctors");
    assert.ok(privateOnes.length >= 1, "expected at least one non-subscribed demo doctor");
  });

  it("toSummary includes verificationStatus", () => {
    const s = toSummary(doctors[0]);
    assert.ok(
      s.verificationStatus === "none" ||
        s.verificationStatus === "pending" ||
        s.verificationStatus === "verified" ||
        s.verificationStatus === "rejected"
    );
  });
});


describe("name search filter (unit of matching logic)", () => {
  it("matches case-insensitive substring on name among public doctors", () => {
    const q = "fernández";
    const hits = doctors
      .filter(isPubliclyListed)
      .filter((d) => d.name.toLowerCase().includes(q));
    assert.ok(hits.some((d) => d.id === "doc-1"));
    const noHit = doctors
      .filter(isPubliclyListed)
      .filter((d) => d.name.toLowerCase().includes("zzzz-not-a-doctor"));
    assert.equal(noHit.length, 0);
  });
});
