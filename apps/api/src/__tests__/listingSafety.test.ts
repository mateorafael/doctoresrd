import assert from "node:assert/strict";
import { it } from "node:test";
import { isPubliclyListedAt } from "../data/fake";

it("directory requires enabled, visible and currently verified doctors in both modes", () => {
  const original = process.env.FREE_MODE;
  const now = new Date("2026-11-07T12:00:00Z");
  const d = { active: true, hidden: false, subscriptionStatus: "active", verificationStatus: "verified", licenseVerifiedUntil: "2026-12-01T00:00:00Z" };
  try {
    for (const mode of ["0", "1"]) {
      process.env.FREE_MODE = mode;
      assert.equal(isPubliclyListedAt(d, now), true);
      assert.equal(isPubliclyListedAt({ ...d, active: false }, now), false);
      assert.equal(isPubliclyListedAt({ ...d, hidden: true }, now), false);
      assert.equal(isPubliclyListedAt({ ...d, verificationStatus: "pending" }, now), false);
      assert.equal(isPubliclyListedAt({ ...d, licenseVerifiedUntil: "2026-10-01T00:00:00Z" }, now), false);
      assert.equal(isPubliclyListedAt({ ...d, subscriptionStatus: "none" }, now), mode === "1");
    }
  } finally {
    if (original === undefined) delete process.env.FREE_MODE;
    else process.env.FREE_MODE = original;
  }
});
