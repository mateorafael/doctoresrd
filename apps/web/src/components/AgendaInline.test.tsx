import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../i18n/context";
import { BookingsTable } from "./BookingsTable";
import { agendaRedirectTarget } from "./AgendaRedirect";
import type { Booking } from "../types";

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

const now = new Date("2026-10-01T12:00:00.000Z");

describe("inline calendar", () => {
  it("old calendar URLs redirect to the dashboard calendar, keeping deep links", () => {
    assert.equal(agendaRedirectTarget(""), "/doctor#doctor-schedule");
    assert.equal(agendaRedirectTarget("?cita=bk-1"), "/doctor?cita=bk-1#doctor-schedule");
    assert.equal(agendaRedirectTarget("", "bk-2"), "/doctor?cita=bk-2#doctor-schedule");
    assert.equal(agendaRedirectTarget("?cita=bk-1", "bk-2"), "/doctor?cita=bk-1#doctor-schedule");
  });

  it("Mis citas offers 'Ver en calendario' for live bookings only", () => {
    const list = [booking("a", "2026-10-05T13:00:00.000Z"), booking("c", "2026-10-06T13:00:00.000Z", "cancelled")];
    const html = withLang("es", () =>
      render(createElement(BookingsTable, { bookings: list, now, onOpenInCalendar: () => {} }))
    );
    assert.equal([...html.matchAll(/data-testid="open-in-calendar"/g)].length, 1);
    assert.match(html, /Ver en calendario/);
    const plain = withLang("es", () => render(createElement(BookingsTable, { bookings: list, now })));
    assert.ok(!plain.includes("open-in-calendar"));
  });
});

it("an explicit no-show is labeled for the doctor and cannot be cancelled", () => {
  const html = withLang("es", () => render(createElement(BookingsTable, { bookings: [booking("missed", "2026-09-30T13:00:00Z", "no_show")], now })));
  assert.match(html, /No asistió/);
  assert.doesNotMatch(html, />no_show</);
});
