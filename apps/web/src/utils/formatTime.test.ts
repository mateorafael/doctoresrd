import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  APPOINTMENT_DISPLAY_TIME_ZONE,
  formatDateTime,
  formatTime,
} from "./formatTime";

describe("formatTime appointment display", () => {
  it("uses UTC wall-clock for ISO (not browser local)", () => {
    // Same encoding as ScheduleWeekGrid.slotStartISO(day, 14, 0)
    const iso = "2026-09-22T14:00:00.000Z";
    const fromGridLabel = formatTime("14:00", "es");
    const fromBookingList = formatTime(iso, "es");
    assert.equal(fromGridLabel, "2:00 p. m.");
    assert.equal(fromBookingList, fromGridLabel);
    assert.equal(formatTime(iso, "en"), "2:00 PM");
  });

  it("keeps grid HH:mm and Mis reservas ISO paths identical for morning slots", () => {
    const iso = "2026-09-22T09:30:00.000Z";
    assert.equal(formatTime("09:30", "es"), formatTime(iso, "es"));
    assert.equal(formatTime(iso, "es"), "9:30 a. m.");
  });

  it("formatDateTime uses the same clock as formatTime / grid", () => {
    const iso = "2026-09-22T14:00:00.000Z";
    const dt = formatDateTime(iso, "es");
    assert.ok(dt.includes(formatTime(iso, "es")), dt);
    assert.equal(APPOINTMENT_DISPLAY_TIME_ZONE, "UTC");
  });

  it("does not shift near-midnight UTC onto the previous local calendar day", () => {
    // In America/New_York this instant is still 2026-09-21 evening.
    const iso = "2026-09-22T02:00:00.000Z";
    const dt = formatDateTime(iso, "en");
    assert.match(dt, /Sep 22/);
    assert.ok(dt.includes("2:00 AM"), dt);
  });
});
