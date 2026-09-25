import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  blockIntervals,
  blockTimeOptions,
  findBlockForCell,
  formatBlockSummary,
  toBlockRequest,
  validateBlockForm,
  type BlockFormState,
} from "./scheduleBlocks";
import { drWallClockToIso } from "./drTime";

/** Week-grid cell instant: Dominican wall-clock (09:00 → 13:00Z). */
const cell = (date: string, hm: string) => drWallClockToIso(date, hm);

const base = {
  locationId: null as string | null,
  startDate: "2026-10-05",
  endDate: "2026-10-07",
  allDay: false,
  startTime: "09:00",
  endTime: "12:00",
};

describe("schedule blocks (web)", () => {
  it("marks the week-grid cells covered by an hour range", () => {
    const blocks = [{ ...base, locationId: "loc-1" }];
    assert.ok(findBlockForCell(blocks, "loc-1", cell("2026-10-06", "09:00")));
    assert.ok(findBlockForCell(blocks, "loc-1", cell("2026-10-06", "11:30")));
    assert.equal(findBlockForCell(blocks, "loc-1", cell("2026-10-06", "12:00")), undefined);
    assert.equal(findBlockForCell(blocks, "loc-1", cell("2026-10-08", "10:00")), undefined);
    assert.equal(findBlockForCell(blocks, "loc-2", cell("2026-10-06", "10:00")), undefined);
    assert.ok(findBlockForCell([base], "loc-2", cell("2026-10-06", "10:00")), "all locations");
  });

  it("all-day blocks cover the whole date range", () => {
    const allDay = { ...base, allDay: true, startTime: null, endTime: null };
    assert.equal(blockIntervals(allDay).length, 1);
    assert.ok(findBlockForCell([allDay], "loc-1", cell("2026-10-05", "07:00")));
    assert.ok(findBlockForCell([allDay], "loc-1", cell("2026-10-07", "19:30")));
    assert.equal(findBlockForCell([allDay], "loc-1", cell("2026-10-08", "07:00")), undefined);
  });

  it("validates the form and builds the request", () => {
    const f: BlockFormState = {
      startDate: "2026-10-05",
      endDate: "",
      allDay: true,
      startTime: "09:00",
      endTime: "12:00",
      locationId: "",
      note: "  Vacaciones ",
    };
    assert.equal(validateBlockForm(f), null);
    assert.deepEqual(toBlockRequest(f), {
      startDate: "2026-10-05",
      endDate: "2026-10-05",
      allDay: true,
      note: "Vacaciones",
    });
    assert.equal(validateBlockForm({ ...f, endDate: "2026-10-01" }), "blockErrDateOrder");
    assert.equal(validateBlockForm({ ...f, startDate: "" }), "blockErrDates");
    assert.equal(
      validateBlockForm({ ...f, allDay: false, startTime: "12:00", endTime: "09:00" }),
      "blockErrTimeOrder"
    );
    assert.deepEqual(
      toBlockRequest({ ...f, allDay: false, locationId: "loc-2", note: "" }),
      {
        startDate: "2026-10-05",
        endDate: "2026-10-05",
        allDay: false,
        startTime: "09:00",
        endTime: "12:00",
        locationId: "loc-2",
      }
    );
  });

  it("formats 12h hours and half-hour options", () => {
    assert.equal(formatBlockSummary(base, "es", "Todo el día").hours, "9:00 a. m. – 12:00 p. m.");
    assert.equal(formatBlockSummary(base, "en", "All day").hours, "9:00 AM – 12:00 PM");
    assert.equal(
      formatBlockSummary({ ...base, allDay: true }, "es", "Todo el día").hours,
      "Todo el día"
    );
    const opts = blockTimeOptions();
    assert.equal(opts[0], "07:00");
    assert.equal(opts[opts.length - 1], "20:00");
    assert.ok(opts.includes("13:30"));
  });
});
