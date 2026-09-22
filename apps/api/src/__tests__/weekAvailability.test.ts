import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  listSlotsForDoctor,
  resetOpenSlotsForTests,
  setWeekAvailability,
} from "../data/slotStore";

describe("setWeekAvailability", () => {
  it("creates and deletes open slots for a week without removing booked", () => {
    resetOpenSlotsForTests();
    const weekStart = new Date("2026-09-21T00:00:00.000Z"); // Mon
    const weekEnd = new Date("2026-09-28T00:00:00.000Z");
    const a = "2026-09-21T09:00:00.000Z";
    const b = "2026-09-21T09:30:00.000Z";
    const first = setWeekAvailability({
      doctorId: "doc-1",
      locationId: "loc-1",
      weekStart,
      weekEnd,
      enabledStarts: [a, b],
    });
    assert.equal(first.created, 2);
    assert.equal(
      listSlotsForDoctor("doc-1", { locationId: "loc-1", from: weekStart, to: weekEnd, status: "open" })
        .length,
      2
    );

    const second = setWeekAvailability({
      doctorId: "doc-1",
      locationId: "loc-1",
      weekStart,
      weekEnd,
      enabledStarts: [a],
    });
    assert.equal(second.deleted, 1);
    assert.equal(
      listSlotsForDoctor("doc-1", { locationId: "loc-1", from: weekStart, to: weekEnd, status: "open" })
        .length,
      1
    );
  });
});
