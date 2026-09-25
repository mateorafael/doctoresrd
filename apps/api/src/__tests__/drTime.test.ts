import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addDaysToDateKey,
  dateKeyDayOfWeek,
  dateKeyFromInput,
  drDateKey,
  drTodayKey,
  drWallClockToIso,
  drWeekStartMonday,
  formatDrDate,
  formatDrDateTime,
  formatDrTime,
  fromDrWallClock,
  partitionBookings,
  sortBookingsForList,
  toDrWallClock,
} from "@doctoresrd/shared";

describe("Dominican time helpers (packages/shared/src/drTime.ts)", () => {
  it("9:00 a. m. Dominican time is 13:00Z and back", () => {
    assert.equal(drWallClockToIso("2026-10-05", 9, 0), "2026-10-05T13:00:00.000Z");
    assert.equal(fromDrWallClock("2026-10-05", "09:00").toISOString(), "2026-10-05T13:00:00.000Z");
    const w = toDrWallClock("2026-10-05T13:00:00.000Z");
    assert.equal(w.date, "2026-10-05");
    assert.equal(w.time, "09:00");
    assert.equal(w.dayOfWeek, 1, "Monday");
    assert.equal(formatDrTime("2026-10-05T13:00:00.000Z", "es"), "9:00 a. m.");
    assert.equal(formatDrTime("2026-10-05T13:00:00.000Z", "en"), "9:00 AM");
    assert.equal(formatDrTime("09:00", "es"), "9:00 a. m.");
  });

  it("no DST: the offset is -4h in January and in July", () => {
    assert.equal(drWallClockToIso("2027-01-15", 9, 30), "2027-01-15T13:30:00.000Z");
    assert.equal(drWallClockToIso("2027-07-15", 9, 30), "2027-07-15T13:30:00.000Z");
  });

  it("uses the Dominican calendar day near midnight UTC", () => {
    // 02:00Z on the 7th is 10:00 p. m. on the 6th in Santo Domingo.
    assert.equal(drDateKey("2026-10-07T02:00:00.000Z"), "2026-10-06");
    assert.equal(formatDrDateTime("2026-10-07T02:00:00.000Z", "en"), "Oct 6, 2026, 10:00 PM");
    assert.equal(drTodayKey(new Date("2026-10-06T03:59:00.000Z")), "2026-10-05");
    assert.equal(drTodayKey(new Date("2026-10-06T04:00:00.000Z")), "2026-10-06");
  });

  it("12-hour edge cases", () => {
    assert.equal(formatDrTime("2026-10-05T04:00:00.000Z", "es"), "12:00 a. m.");
    assert.equal(formatDrTime("2026-10-05T16:30:00.000Z", "es"), "12:30 p. m.");
    assert.equal(formatDrTime("2026-10-05T23:30:00.000Z", "en"), "7:30 PM");
    assert.equal(formatDrTime("24:00", "en"), "12:00 AM");
    assert.equal(formatDrTime("not a time", "es"), "not a time");
  });

  it("calendar helpers", () => {
    assert.equal(addDaysToDateKey("2026-12-30", 3), "2027-01-02");
    assert.equal(dateKeyDayOfWeek("2026-10-04"), 0, "Sunday");
    assert.equal(drWeekStartMonday("2026-10-04"), "2026-09-28");
    assert.equal(drWeekStartMonday("2026-09-28"), "2026-09-28");
    // Monday 01:00Z is still Sunday evening in Santo Domingo → previous week.
    assert.equal(drWeekStartMonday(new Date("2026-09-28T01:00:00.000Z")), "2026-09-21");
    assert.equal(dateKeyFromInput("2026-09-28"), "2026-09-28");
    assert.equal(dateKeyFromInput("2026-09-28T00:00:00.000Z"), "2026-09-28");
    assert.equal(dateKeyFromInput("2026-09-28T04:00:00.000Z"), "2026-09-28");
    assert.equal(dateKeyFromInput("nope"), null);
    assert.equal(formatDrDate("2026-10-06T19:30:00.000Z", "es", "long"), "martes, 6 de octubre de 2026");
    assert.equal(formatDrDate("2026-10-05", "en"), "Oct 5, 2026");
  });
});

describe("Mis reservas order (packages/shared/src/bookingOrder.ts)", () => {
  const now = new Date("2026-10-01T12:00:00.000Z");
  const b = (id: string, start: string, status = "confirmed") => ({
    id,
    status,
    start,
    end: new Date(new Date(start).getTime() + 30 * 60_000).toISOString(),
  });
  const list = [
    b("past-old", "2026-08-12T14:00:00.000Z", "completed"),
    b("up-later", "2026-10-20T13:00:00.000Z"),
    b("cancelled-future", "2026-10-03T13:00:00.000Z", "cancelled"),
    b("past-recent", "2026-09-30T15:00:00.000Z"),
    b("up-soon", "2026-10-02T13:00:00.000Z", "pending"),
    b("in-progress", "2026-10-01T11:45:00.000Z"),
  ];

  it("upcoming first (soonest first), then past + cancelled (most recent first)", () => {
    const { upcoming, past } = partitionBookings(list, now);
    assert.deepEqual(upcoming.map((x) => x.id), ["in-progress", "up-soon", "up-later"]);
    assert.deepEqual(past.map((x) => x.id), ["cancelled-future", "past-recent", "past-old"]);
    assert.deepEqual(sortBookingsForList(list, now).map((x) => x.id), [
      "in-progress",
      "up-soon",
      "up-later",
      "cancelled-future",
      "past-recent",
      "past-old",
    ]);
  });
});
