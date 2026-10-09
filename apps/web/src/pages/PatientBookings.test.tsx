/** "Mis citas": list rendering (DR time, doctor, address, cancel only when allowed). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../i18n/context";
import { emrDictEs } from "../i18n/emrDict";
import type { PatientBookingView } from "../api/emr";
import { PatientBookingList } from "./PatientBookingsPage";

const wrap = (el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(I18nProvider, null, el)));

const base: PatientBookingView = {
  id: "b1",
  doctorId: "doc-1",
  doctorName: "Dra. María Fernández",
  specialty: "Cardiología",
  locationName: "Centro Médico",
  address: "Av. Lincoln 1, Santo Domingo",
  locationPhone: "809-555-0000",
  start: "2026-11-03T14:30:00.000Z",
  end: "2026-11-03T15:00:00.000Z",
  status: "confirmed",
  cancelledAt: null,
  cancelledBy: null,
  cancellationReason: null,
  canCancel: true,
};

describe("PatientBookingList", () => {
  it("shows DR time, doctor link, address, phone and a cancel button when allowed", () => {
    const html = wrap(createElement(PatientBookingList, { items: [base], emptyText: "vacío", onCancel: () => {} }));
    assert.match(html, /10:30/);
    assert.ok(html.includes(emrDictEs.drTimeShort));
    assert.match(html, /href="\/doctors\/doc-1"/);
    assert.ok(html.includes("Av. Lincoln 1, Santo Domingo"));
    assert.match(html, /href="tel:8095550000"/);
    assert.ok(html.includes("Cancelar cita"));
  });

  it("no cancel button for past/cancelled ones; shows who cancelled", () => {
    const html = wrap(
      createElement(PatientBookingList, {
        items: [{ ...base, status: "cancelled", canCancel: false, cancelledBy: "patient" }, { ...base, id: "b2", canCancel: false }],
        emptyText: "vacío",
        onCancel: () => {},
      })
    );
    assert.ok(!html.includes("Cancelar cita"));
    assert.ok(html.includes(emrDictEs.myBookingsCancelledByYou));
  });

  it("empty state", () => {
    assert.ok(wrap(createElement(PatientBookingList, { items: [], emptyText: "No tienes citas próximas." })).includes("No tienes citas próximas."));
  });
});
