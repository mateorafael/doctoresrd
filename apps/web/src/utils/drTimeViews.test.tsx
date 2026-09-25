/**
 * Item 18 end-to-end time-zone proof (web side). `npm test` runs this file
 * with the default TZ, TZ=Asia/Tokyo and TZ=America/Los_Angeles: the browser's
 * zone must never move an appointment. The 9:00 a. m. cell of the week grid is
 * 13:00Z, and Mis reservas / booking confirmation / block conflicts / admin
 * formatting all read it back as 9:00 a. m.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../i18n/context";
import { MemoryRouter } from "react-router-dom";
import { BookingsTable } from "../components/BookingsTable";
import { BookingConfirmation, BookingWhenLine } from "../components/BookingSummary";
import type { Booking, ScheduleBlock } from "../types";
import {
  countByGridDay,
  currentGridWeekStart,
  gridCellOf,
  gridCellStartIso,
  gridRows,
  gridWeek,
  shiftGridWeek,
} from "./scheduleGrid";
import { formatDateTime, formatTime } from "./formatTime";
import { findBlockForCell, formatBlockSummary } from "./scheduleBlocks";
import { formatRdDateTime } from "./billingState";
import { initialDayWindowStart } from "./dayWindow";
import { drDayStart, drTodayKey, addDaysToDateKey } from "./drTime";

const EXPECTED_OFFSETS: Record<string, number> = {
  "Asia/Tokyo": -540,
  "America/Los_Angeles": 480,
};

function withLang<T>(lang: "es" | "en", run: () => T): T {
  const g = globalThis as { localStorage?: Storage };
  const prev = g.localStorage;
  g.localStorage = {
    getItem: () => lang,
    setItem: () => {},
    removeItem: () => {},
    clear: () => {},
    key: () => null,
    length: 0,
  } as Storage;
  try {
    return run();
  } finally {
    if (prev) g.localStorage = prev;
    else delete g.localStorage;
  }
}

function render(el: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(I18nProvider, null, el)).replace(/&amp;/g, "&");
}

const now = new Date("2026-10-01T12:00:00.000Z");
const DAY = "2026-10-05"; // Monday, in the future relative to `now`

function booking(id: string, start: string, status: Booking["status"] = "confirmed"): Booking {
  return {
    id,
    doctorId: "doc-1",
    locationId: "loc-1",
    slotId: `slot-${id}`,
    patientName: `Paciente ${id}`,
    phone: "809-555-0000",
    email: `${id}@example.com`,
    status,
    start,
    end: new Date(new Date(start).getTime() + 30 * 60_000).toISOString(),
    createdAt: "2026-09-01T12:00:00.000Z",
  };
}

describe(`week grid ↔ Mis reservas (process TZ=${process.env.TZ ?? "(default)"})`, () => {
  it("really runs in the requested process time zone", () => {
    const tz = process.env.TZ;
    if (tz && tz in EXPECTED_OFFSETS) {
      assert.equal(new Date("2026-01-15T12:00:00.000Z").getTimezoneOffset(), EXPECTED_OFFSETS[tz]);
    }
  });

  it("the 9:00 a. m. grid row is 13:00Z on that Dominican day", () => {
    const row = gridRows("es").find((r) => r.hm === "09:00")!;
    assert.equal(row.label, "9:00 a. m.");
    assert.equal(gridRows("en").find((r) => r.hm === "09:00")!.label, "9:00 AM");
    assert.equal(gridRows("es")[0]!.label, "7:00 a. m.");
    assert.equal(gridRows("es").at(-1)!.label, "7:30 p. m.");
    const iso = gridCellStartIso(DAY, row.hour, row.minute);
    assert.equal(iso, "2026-10-05T13:00:00.000Z");
    assert.deepEqual(gridCellOf(iso), { day: DAY, hm: "09:00" });
    // A late-evening cell stays on its Dominican day (UTC is already the next day).
    assert.deepEqual(gridCellOf(gridCellStartIso(DAY, 19, 30)), { day: DAY, hm: "19:30" });
  });

  it("grid weeks are Dominican Mon–Sun, independent of the browser zone", () => {
    const w = gridWeek("2026-10-05");
    assert.deepEqual(w.days, [
      "2026-10-05",
      "2026-10-06",
      "2026-10-07",
      "2026-10-08",
      "2026-10-09",
      "2026-10-10",
      "2026-10-11",
    ]);
    assert.equal(w.from, "2026-10-05T04:00:00.000Z");
    assert.equal(w.to, "2026-10-12T04:00:00.000Z");
    assert.equal(shiftGridWeek("2026-10-05", 1), "2026-10-12");
    // Sunday 11 p. m. in Santo Domingo = Monday 03:00Z → still the old week.
    assert.equal(currentGridWeekStart(new Date("2026-10-12T03:00:00.000Z")), "2026-10-05");
    assert.equal(currentGridWeekStart(new Date("2026-10-12T04:00:00.000Z")), "2026-10-12");
    const counts = countByGridDay(w.days, [
      gridCellStartIso("2026-10-05", 9, 0),
      gridCellStartIso("2026-10-05", 19, 30),
      gridCellStartIso("2026-10-11", 19, 30),
    ]);
    assert.deepEqual(counts, [2, 0, 0, 0, 0, 0, 1]);
    // Phone day window: Wednesday 10 p. m. DR opens on Wednesday (index 2).
    assert.equal(
      initialDayWindowStart(drDayStart("2026-10-05").getTime(), Date.parse("2026-10-08T02:00:00.000Z")),
      2
    );
  });

  it("booked 9:00 a. m. slot shows 9:00 a. m. in Mis reservas, at the top under Próximas", () => {
    const nineAm = gridCellStartIso(DAY, 9, 0);
    const list = [
      booking("past-1", "2026-08-12T14:00:00.000Z", "completed"),
      booking("cancelled-1", "2026-10-06T14:00:00.000Z", "cancelled"),
      booking("later-1", gridCellStartIso("2026-10-20", 15, 30)),
      booking("nine", nineAm),
      booking("past-2", "2026-09-22T15:00:00.000Z"),
    ];
    const es = withLang("es", () => render(createElement(BookingsTable, { bookings: list, now })));
    const iUp = es.indexOf("Próximas");
    const iPast = es.indexOf("Pasadas");
    assert.ok(iUp >= 0 && iPast > iUp, "Próximas before Pasadas");
    const order = [...es.matchAll(/data-booking-id="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(order, ["nine", "later-1", "cancelled-1", "past-2", "past-1"]);
    const nineRow = es.slice(es.indexOf('data-booking-id="nine"'));
    assert.match(nineRow, /5 oct 2026, 9:00 a\. m\./);
    assert.ok(!es.includes("5:00 a. m."), "never the UTC-shifted 5:00 a. m.");
    assert.match(es, /20 oct 2026, 3:30 p\. m\./);
    // Cancelled is clearly marked.
    assert.match(es.slice(es.indexOf('data-booking-id="cancelled-1"')), /badge-cancelled[^>]*>Cancelada/);
    // Only upcoming active bookings get a cancel button.
    assert.equal((es.match(/btn btn-danger"/g) ?? []).length, 2);

    const en = withLang("en", () => render(createElement(BookingsTable, { bookings: list, now })));
    assert.ok(en.indexOf("Upcoming") < en.indexOf("Past"));
    assert.match(en, /Oct 5, 2026, 9:00 AM/);
  });

  it("empty upcoming group says so, past still listed", () => {
    const html = withLang("es", () =>
      render(createElement(BookingsTable, { bookings: [booking("p", "2026-08-12T14:00:00.000Z", "completed")], now }))
    );
    assert.match(html, /No tienes citas próximas\./);
    assert.ok(html.indexOf("Próximas") < html.indexOf("Pasadas"));
  });

  it("booking confirmation, block conflicts and admin/billing dates: 9:00 a. m.", () => {
    const nineAm = gridCellStartIso(DAY, 9, 0);
    assert.equal(formatTime(nineAm, "es"), "9:00 a. m.");
    assert.equal(formatDateTime(nineAm, "es"), "5 oct 2026, 9:00 a. m.");
    assert.equal(formatDateTime(nineAm, "en"), "Oct 5, 2026, 9:00 AM");
    assert.equal(formatRdDateTime(nineAm, "es"), "5 oct 2026, 9:00 a. m.");

    const block: ScheduleBlock = {
      id: "b1",
      doctorId: "doc-1",
      locationId: null,
      startDate: DAY,
      endDate: DAY,
      allDay: false,
      startTime: "09:00",
      endTime: "10:00",
      createdAt: "",
    };
    assert.ok(findBlockForCell([block], "loc-1", gridCellStartIso(DAY, 9, 0)));
    assert.ok(findBlockForCell([block], "loc-1", gridCellStartIso(DAY, 9, 30)));
    assert.equal(findBlockForCell([block], "loc-1", gridCellStartIso(DAY, 10, 0)), undefined);
    assert.equal(findBlockForCell([block], "loc-1", gridCellStartIso(DAY, 8, 30)), undefined);
    assert.deepEqual(formatBlockSummary(block, "es", "Todo el día"), {
      dates: "lun, 5 oct 2026",
      hours: "9:00 a. m. – 10:00 a. m.",
    });
  });

  it("patient picks 2:30 p. m. → form header, confirmation and Mis reservas all say 2:30 p. m. (stored 18:30Z)", () => {
    // Rafael's report: picking 2:30 p. m. looked like 10:30 a. m. (4-hour shift).
    const row = gridRows("es").find((r) => r.hm === "14:30")!;
    assert.equal(row.label, "2:30 p. m.");
    const start = gridCellStartIso(DAY, row.hour, row.minute);
    assert.equal(start, "2026-10-05T18:30:00.000Z", "stored instant");
    assert.deepEqual(gridCellOf(start), { day: DAY, hm: "14:30" }, "shown back in the same grid cell");
    const b = booking("two-thirty", start); // what POST /bookings returns
    assert.equal(b.end, "2026-10-05T19:00:00.000Z");

    for (const [lang, time, end, date] of [
      ["es", "2:30 p. m.", "3:00 p. m.", "5 oct 2026"],
      ["en", "2:30 PM", "3:00 PM", "Oct 5, 2026"],
    ] as const) {
      const form = withLang(lang, () => render(createElement(BookingWhenLine, { start })));
      assert.ok(form.includes(`${date}, ${time}`), form);
      const confirm = withLang(lang, () =>
        render(
          createElement(
            MemoryRouter,
            null,
            createElement(BookingConfirmation, {
              doctorId: "doc-1",
              doctorName: "Dra. María Fernández",
              booking: b,
              onBookAnother: () => {},
            })
          )
        )
      );
      assert.ok(confirm.includes(`${date}, ${time} – ${end}`), confirm);
      const list = withLang(lang, () => render(createElement(BookingsTable, { bookings: [b], now })));
      assert.ok(list.includes(`${date}, ${time}`), list);
      for (const html of [form, confirm, list]) {
        assert.ok(!html.includes("10:30"), "never the 4-hour-shifted 10:30");
        assert.ok(!/6:30 (p\. m\.|PM)/.test(html), "never raw UTC 6:30 p. m.");
      }
    }
  });

  it("today's Dominican date drives the grid, not the browser's", () => {
    const today = drTodayKey();
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(today));
    assert.equal(addDaysToDateKey(today, 7) > today, true);
  });
});
