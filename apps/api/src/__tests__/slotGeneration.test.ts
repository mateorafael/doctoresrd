import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  AvailabilityException,
  SlotRecord,
  WeeklyHours,
} from "@doctoresrd/shared";
import {
  generateSlots,
  resolveDayWindows,
  slotIdFor,
} from "../services/slotGeneration";

const hours: WeeklyHours[] = [
  { locationId: "loc-a", dayOfWeek: 1, openTime: "09:00", closeTime: "11:00" }, // Mon 2h → 4 × 30m
];

describe("generateSlots", () => {
  it("creates deterministic 30-minute open slots from weekly hours", () => {
    // Monday 2026-09-21
    const from = new Date("2026-09-21T00:00:00.000Z");
    const to = new Date("2026-09-22T00:00:00.000Z");
    const result = generateSlots({
      doctorId: "doc-a",
      locationIds: ["loc-a"],
      weeklyHours: hours,
      from,
      to,
      slotLengthMinutes: 30,
    });
    assert.equal(result.created, 4);
    assert.equal(result.slots.length, 4);
    assert.equal(result.slots[0]?.start, "2026-09-21T09:00:00.000Z");
    assert.equal(result.slots[0]?.end, "2026-09-21T09:30:00.000Z");
    assert.equal(result.slots[0]?.status, "open");
    assert.equal(
      result.slots[0]?.id,
      slotIdFor("loc-a", new Date("2026-09-21T09:00:00.000Z"))
    );
  });

  it("skips overlapping existing slots (idempotent regenerate)", () => {
    const from = new Date("2026-09-21T00:00:00.000Z");
    const to = new Date("2026-09-22T00:00:00.000Z");
    const existing: SlotRecord[] = [
      {
        id: "kept",
        doctorId: "doc-a",
        locationId: "loc-a",
        start: "2026-09-21T09:00:00.000Z",
        end: "2026-09-21T09:30:00.000Z",
        status: "booked",
      },
    ];
    const first = generateSlots({
      doctorId: "doc-a",
      locationIds: ["loc-a"],
      weeklyHours: hours,
      existingSlots: existing,
      from,
      to,
    });
    assert.equal(first.created, 3);
    assert.equal(first.skippedOverlapping, 1);

    const second = generateSlots({
      doctorId: "doc-a",
      locationIds: ["loc-a"],
      weeklyHours: hours,
      existingSlots: first.slots,
      from,
      to,
    });
    assert.equal(second.created, 0);
    assert.ok(second.skippedOverlapping >= 4);
    assert.equal(
      second.slots.filter((s) => s.status === "booked").length,
      1
    );
  });

  it("respects block exceptions", () => {
    const from = new Date("2026-09-21T00:00:00.000Z");
    const to = new Date("2026-09-22T00:00:00.000Z");
    const exceptions: AvailabilityException[] = [
      {
        id: "ex",
        doctorId: "doc-a",
        locationId: "loc-a",
        date: "2026-09-21",
        type: "block",
      },
    ];
    const result = generateSlots({
      doctorId: "doc-a",
      locationIds: ["loc-a"],
      weeklyHours: hours,
      exceptions,
      from,
      to,
    });
    assert.equal(result.created, 0);
  });

  it("uses special_hours instead of weekly hours", () => {
    const from = new Date("2026-09-21T00:00:00.000Z");
    const to = new Date("2026-09-22T00:00:00.000Z");
    const exceptions: AvailabilityException[] = [
      {
        id: "ex",
        doctorId: "doc-a",
        locationId: "loc-a",
        date: "2026-09-21",
        type: "special_hours",
        openTime: "10:00",
        closeTime: "11:00",
      },
    ];
    const result = generateSlots({
      doctorId: "doc-a",
      locationIds: ["loc-a"],
      weeklyHours: hours,
      exceptions,
      from,
      to,
    });
    assert.equal(result.created, 2);
    assert.equal(result.slots[0]?.start, "2026-09-21T10:00:00.000Z");
  });
});

describe("resolveDayWindows", () => {
  it("returns weekly windows when no exception", () => {
    const day = new Date("2026-09-21T00:00:00.000Z"); // Monday
    const windows = resolveDayWindows("loc-a", "doc-a", day, hours, []);
    assert.deepEqual(windows, [{ openTime: "09:00", closeTime: "11:00" }]);
  });
});
