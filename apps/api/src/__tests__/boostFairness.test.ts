import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BOOST_AMOUNT_DOP,
  BOOST_AMOUNT_STRIPE_CENTAVOS,
  BOOST_DURATION_MS,
} from "@doctoresrd/shared";
import {
  computeScheduleFullness,
  isBoostActive,
  sortDoctorsByBoostFairness,
} from "../services/boostFairness";

describe("sortDoctorsByBoostFairness", () => {
  it("puts boosted doctors first, ordered by ascending scheduleFullness", () => {
    const sorted = sortDoctorsByBoostFairness([
      {
        id: "a",
        isBoosted: true,
        scheduleFullness: 0.9,
        ratingsAvg: 5,
      },
      {
        id: "b",
        isBoosted: false,
        scheduleFullness: 0.1,
        ratingsAvg: 4.9,
      },
      {
        id: "c",
        isBoosted: true,
        scheduleFullness: 0.2,
        ratingsAvg: 4,
      },
    ]);
    assert.deepEqual(
      sorted.map((d) => d.id),
      ["c", "a", "b"]
    );
  });

  it("sorts non-boosted by scheduleFullness asc then distance asc (not by rating)", () => {
    const sorted = sortDoctorsByBoostFairness([
      {
        id: "x",
        isBoosted: false,
        scheduleFullness: 0.5,
        ratingsAvg: 4.0,
        distanceMiles: 1,
      },
      {
        id: "y",
        isBoosted: false,
        scheduleFullness: 0.5,
        ratingsAvg: 4.8,
        distanceMiles: 10,
      },
      {
        id: "z",
        isBoosted: false,
        scheduleFullness: 0.5,
        ratingsAvg: 4.8,
        distanceMiles: 2,
      },
      {
        id: "w",
        isBoosted: false,
        scheduleFullness: 0.2,
        ratingsAvg: 3.0,
        distanceMiles: 50,
      },
    ]);
    // Lower fullness first (w), then among equal fullness: closer first (x, z, y)
    assert.deepEqual(
      sorted.map((d) => d.id),
      ["w", "x", "z", "y"]
    );
  });

  it("does not prefer higher star ratings among non-boosted peers", () => {
    const sorted = sortDoctorsByBoostFairness([
      {
        id: "low-stars",
        isBoosted: false,
        scheduleFullness: 0.4,
        ratingsAvg: 2.0,
        distanceMiles: 5,
      },
      {
        id: "high-stars",
        isBoosted: false,
        scheduleFullness: 0.4,
        ratingsAvg: 5.0,
        distanceMiles: 5,
      },
    ]);
    // Same fullness + distance → stable by id, not by ratingsAvg
    assert.deepEqual(
      sorted.map((d) => d.id),
      ["high-stars", "low-stars"]
    );
  });

  it("does not mutate the input array", () => {
    const input = [
      { id: "1", isBoosted: false, scheduleFullness: 0, ratingsAvg: 1 },
      { id: "2", isBoosted: true, scheduleFullness: 0, ratingsAvg: 1 },
    ];
    const copy = [...input];
    sortDoctorsByBoostFairness(input);
    assert.deepEqual(input, copy);
  });

  it("ranks verified above unverified when boost, rating, and fullness are equal", () => {
    const sorted = sortDoctorsByBoostFairness([
      {
        id: "unverified",
        isBoosted: false,
        scheduleFullness: 0.5,
        ratingsAvg: 4.5,
        exequaturVerified: false,
      },
      {
        id: "verified",
        isBoosted: false,
        scheduleFullness: 0.5,
        ratingsAvg: 4.5,
        exequaturVerified: true,
      },
      {
        id: "pending",
        isBoosted: false,
        scheduleFullness: 0.5,
        ratingsAvg: 4.5,
        exequaturVerified: false,
      },
    ]);
    assert.equal(sorted[0].id, "verified");
    assert.ok(sorted.slice(1).every((d) => d.id !== "verified" || d === sorted[0]));
  });

  it("ranks verified above unverified among boosted peers with equal fullness", () => {
    const sorted = sortDoctorsByBoostFairness([
      {
        id: "boost-none",
        isBoosted: true,
        scheduleFullness: 0.4,
        ratingsAvg: 4.5,
        exequaturVerified: false,
      },
      {
        id: "boost-verified",
        isBoosted: true,
        scheduleFullness: 0.4,
        ratingsAvg: 4.5,
        exequaturVerified: true,
      },
    ]);
    assert.deepEqual(
      sorted.map((d) => d.id),
      ["boost-verified", "boost-none"]
    );
  });

  it("treats pending/rejected/undefined as not verified", () => {
    const sorted = sortDoctorsByBoostFairness([
      {
        id: "rejected",
        isBoosted: false,
        scheduleFullness: 0.3,
        ratingsAvg: 4.8,
        exequaturVerified: false,
      },
      {
        id: "ok",
        isBoosted: false,
        scheduleFullness: 0.3,
        ratingsAvg: 4.8,
        exequaturVerified: true,
      },
      {
        id: "unset",
        isBoosted: false,
        scheduleFullness: 0.3,
        ratingsAvg: 4.8,
      },
    ]);
    assert.equal(sorted[0].id, "ok");
  });
});

describe("computeScheduleFullness", () => {
  it("returns 0 for empty", () => {
    assert.equal(computeScheduleFullness([]), 0);
  });

  it("returns booked/total", () => {
    assert.equal(
      computeScheduleFullness([
        { status: "open" },
        { status: "booked" },
        { status: "booked" },
        { status: "blocked" },
      ]),
      0.5
    );
  });
});

describe("isBoostActive", () => {
  it("requires boostEnabled", () => {
    assert.equal(isBoostActive(false, null), false);
  });

  it("treats null expiry as active when enabled", () => {
    assert.equal(isBoostActive(true, null), true);
  });

  it("checks expiry", () => {
    const now = new Date("2026-09-21T12:00:00.000Z");
    assert.equal(
      isBoostActive(true, "2026-09-20T00:00:00.000Z", now),
      false
    );
    assert.equal(
      isBoostActive(true, "2026-09-22T00:00:00.000Z", now),
      true
    );
  });
});

describe("boost pricing constants", () => {
  it("exposes RD$500 for 3 days (500 DOP; 50000 Stripe centavos; 72h)", () => {
    assert.equal(BOOST_AMOUNT_DOP, 500);
    assert.equal(BOOST_AMOUNT_STRIPE_CENTAVOS, 50000);
    assert.equal(BOOST_DURATION_MS, 72 * 60 * 60 * 1000);
  });
});

describe("boost expiry ranking", () => {
  it("treats boost as active within 72h of purchase", () => {
    const now = new Date("2026-09-21T12:00:00.000Z");
    const expires = new Date(now.getTime() + BOOST_DURATION_MS);
    assert.equal(isBoostActive(true, expires.toISOString(), now), true);
    // just before expiry
    assert.equal(
      isBoostActive(true, expires.toISOString(), new Date(expires.getTime() - 1)),
      true
    );
  });

  it("treats expired boost as not active", () => {
    const now = new Date("2026-09-21T12:00:00.000Z");
    const expired = new Date(now.getTime() - 1);
    assert.equal(isBoostActive(true, expired.toISOString(), now), false);
  });

  it("does not rank expired boost as boosted", () => {
    const now = new Date("2026-09-21T12:00:00.000Z");
    const expiredAt = new Date(now.getTime() - 60_000).toISOString();
    const activeUntil = new Date(now.getTime() + BOOST_DURATION_MS).toISOString();

    const doctors = [
      {
        id: "expired-boost",
        isBoosted: isBoostActive(true, expiredAt, now),
        scheduleFullness: 0.1,
        ratingsAvg: 5,
      },
      {
        id: "active-boost",
        isBoosted: isBoostActive(true, activeUntil, now),
        scheduleFullness: 0.5,
        ratingsAvg: 4,
      },
      {
        id: "never-boosted",
        isBoosted: isBoostActive(false, null, now),
        scheduleFullness: 0,
        ratingsAvg: 4.9,
      },
    ];

    const sorted = sortDoctorsByBoostFairness(doctors);
    assert.equal(sorted[0].id, "active-boost");
    assert.equal(sorted[0].isBoosted, true);
    assert.ok(sorted.slice(1).every((d) => !d.isBoosted));
    assert.equal(
      sorted.find((d) => d.id === "expired-boost")!.isBoosted,
      false
    );
  });
});
