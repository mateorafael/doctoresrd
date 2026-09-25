import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  bookingStatusKey,
  cancelResultMessageKey,
  fillTemplate,
  isBookingCancellable,
  refreshAfterCancel,
} from "./bookingCancel";
import { dict } from "../i18n/dict";

const now = new Date("2026-09-25T12:00:00.000Z");

describe("isBookingCancellable", () => {
  it("allows upcoming confirmed/pending bookings", () => {
    assert.equal(isBookingCancellable({ status: "confirmed", start: "2026-09-26T15:00:00.000Z" }, now), true);
    assert.equal(isBookingCancellable({ status: "pending", start: "2026-09-26T15:00:00.000Z" }, now), true);
  });
  it("rejects past, cancelled, or completed bookings", () => {
    assert.equal(isBookingCancellable({ status: "confirmed", start: "2026-09-24T15:00:00.000Z" }, now), false);
    assert.equal(isBookingCancellable({ status: "cancelled", start: "2026-09-26T15:00:00.000Z" }, now), false);
    assert.equal(isBookingCancellable({ status: "completed", start: "2026-09-26T15:00:00.000Z" }, now), false);
  });
});

describe("cancel result messages", () => {
  it("picks the message by email outcome", () => {
    assert.equal(cancelResultMessageKey({ emailSent: true }), "bookingCancelledEmailSent");
    assert.equal(
      cancelResultMessageKey({ emailSent: false, emailError: "not_configured" }),
      "bookingCancelledEmailNotConfigured"
    );
    assert.equal(
      cancelResultMessageKey({ emailSent: false, emailError: "send_failed" }),
      "bookingCancelledEmailFailed"
    );
  });
  it("not-configured message says the cancellation worked but email was not sent", () => {
    const es = dict.es.bookingCancelledEmailNotConfigured;
    assert.match(es, /Cita cancelada/);
    assert.match(es, /no se envió el correo/);
    assert.match(es, /no está configurado/);
    assert.equal(
      fillTemplate(dict.es.bookingCancelledEmailSent, { email: "a@b.co" }),
      "Cita cancelada. Le enviamos un correo a a@b.co."
    );
  });
  it("status labels exist in both languages", () => {
    for (const s of ["pending", "confirmed", "cancelled", "completed"]) {
      const key = bookingStatusKey(s)!;
      assert.ok(dict.es[key]);
      assert.ok(dict.en[key]);
    }
    assert.equal(dict.es.bookingStatusCancelled, "Cancelada");
    assert.equal(dict.es.cancelBooking, "Cancelar cita");
  });
});

describe("refreshAfterCancel (schedule grid shows the freed slot without reload)", () => {
  it("reloads blocks and bumps the week grid reloadKey", () => {
    const calls: string[] = [];
    let gridKey = 0;
    refreshAfterCancel({
      reloadBlocks: () => calls.push("blocks"),
      bumpGridReloadKey: () => {
        gridKey += 1;
        calls.push("grid");
      },
    });
    assert.deepEqual(calls, ["blocks", "grid"]);
    assert.equal(gridKey, 1);
  });
});
