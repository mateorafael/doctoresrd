import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../i18n/context";
import { InlineBookingForm } from "../components/InlineBookingForm";
import { bookingRedirectTarget } from "./BookingPage";

const wrap = (el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(I18nProvider, null, el)));

describe("inline booking on the doctor profile", () => {
  it("legacy /book redirects to the profile #reservar, keeping ?slot=", () => {
    assert.equal(bookingRedirectTarget("doc-1", null), "/doctors/doc-1#reservar");
    assert.equal(bookingRedirectTarget("doc-1", "s 1"), "/doctors/doc-1?slot=s%201#reservar");
  });
  it("renders the patient form in place (no link to /book)", () => {
    const html = wrap(createElement(InlineBookingForm, {
      doctorId: "doc-1", doctorName: "Dr. X",
      slot: { id: "s1", doctorId: "doc-1", locationId: "l1", start: "2030-01-01T14:00:00Z", end: "2030-01-01T14:30:00Z" },
      onClose: () => undefined, onBookAnother: () => undefined,
    }));
    assert.match(html, /inline-booking-form/);
    assert.match(html, /autoComplete="tel"|autocomplete="tel"/i);
    assert.doesNotMatch(html, /\/book/);
  });
  it("profile no longer navigates to /book or shows the big CTA under the grid", () => {
    const src = readFileSync(new URL("./DoctorProfilePage.tsx", import.meta.url), "utf8");
    assert.doesNotMatch(src, /\/book[?`"]/);
    assert.doesNotMatch(src, /booking-cta/);
    assert.match(src, /InlineBookingForm/);
  });
});

import { isPastCell } from "../components/ScheduleWeekGrid";
describe("past slots in the public week grid", () => {
  it("cells that already started are not bookable", () => {
    const now = Date.parse("2026-10-23T18:00:00.000Z"); // 2:00 p. m. DR
    assert.equal(isPastCell("2026-10-22T13:00:00.000Z", now), true);
    assert.equal(isPastCell("2026-10-23T17:30:00.000Z", now), true);
    assert.equal(isPastCell("2026-10-23T18:00:00.000Z", now), true);
    assert.equal(isPastCell("2026-10-23T18:30:00.000Z", now), false);
  });
});
