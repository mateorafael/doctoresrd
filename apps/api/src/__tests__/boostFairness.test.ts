import assert from "node:assert/strict";
import { describe, it } from "node:test";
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

  it("sorts non-boosted by rating desc then distance asc", () => {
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
    ]);
    assert.deepEqual(
      sorted.map((d) => d.id),
      ["z", "y", "x"]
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
