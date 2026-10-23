import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Booking, SlotRecord } from "@doctoresrd/shared";
import {
  createBooking,
  type BookingStore,
} from "../services/bookingService";

function memoryStore(initial: SlotRecord[]): BookingStore & {
  slots: Map<string, SlotRecord>;
  bookings: Booking[];
} {
  const slots = new Map(initial.map((s) => [s.id, { ...s }]));
  const bookings: Booking[] = [];
  let n = 0;
  return {
    slots,
    bookings,
    findSlot(id) {
      return slots.get(id);
    },
    markSlotBooked(id) {
      const s = slots.get(id);
      if (!s) return undefined;
      if (s.status !== "open") return s;
      const updated = { ...s, status: "booked" as const };
      slots.set(id, updated);
      return updated;
    },
    createBooking(b) {
      bookings.push(b);
      return b;
    },
    nextBookingId() {
      n += 1;
      return `book-test-${n}`;
    },
  };
}

const openSlot: SlotRecord = {
  id: "slot-1",
  doctorId: "doc-1",
  locationId: "loc-1",
  start: "2099-09-22T15:00:00.000Z",
  end: "2099-09-22T15:30:00.000Z",
  status: "open",
};

describe("createBooking failure paths", () => {
  it("rejects missing patient fields", () => {
    const store = memoryStore([openSlot]);
    const result = createBooking(store, {
      doctorId: "doc-1",
      slotId: "slot-1",
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.code, "MISSING_PATIENT_FIELDS");
      assert.equal(result.status, 400);
    }
  });

  it("rejects unknown slot", () => {
    const store = memoryStore([openSlot]);
    const result = createBooking(store, {
      doctorId: "doc-1",
      slotId: "missing",
      patientName: "A",
      phone: "1",
      email: "a@b.c",
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.code, "SLOT_NOT_FOUND");
      assert.equal(result.status, 404);
    }
  });

  it("rejects already booked slot", () => {
    const store = memoryStore([{ ...openSlot, status: "booked" }]);
    const result = createBooking(store, {
      doctorId: "doc-1",
      slotId: "slot-1",
      patientName: "A",
      phone: "1",
      email: "a@b.c",
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.code, "SLOT_ALREADY_BOOKED");
      assert.equal(result.status, 409);
    }
  });

  it("rejects blocked / not-open slot", () => {
    const store = memoryStore([{ ...openSlot, status: "blocked" }]);
    const result = createBooking(store, {
      doctorId: "doc-1",
      slotId: "slot-1",
      patientName: "A",
      phone: "1",
      email: "a@b.c",
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.code, "SLOT_NOT_OPEN");
      assert.equal(result.status, 409);
    }
  });

  it("books open slot and marks it booked", () => {
    const store = memoryStore([openSlot]);
    const result = createBooking(store, {
      doctorId: "doc-1",
      slotId: "slot-1",
      patientName: "Juan",
      phone: "+1809555",
      email: "juan@example.com",
    });
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.booking.status, "confirmed");
      assert.equal(result.slot.status, "booked");
      assert.equal(store.slots.get("slot-1")?.status, "booked");
      assert.equal(store.bookings.length, 1);
    }

    const second = createBooking(store, {
      doctorId: "doc-1",
      slotId: "slot-1",
      patientName: "Other",
      phone: "2",
      email: "o@e.com",
    });
    assert.equal(second.ok, false);
    if (!second.ok) {
      assert.equal(second.code, "SLOT_ALREADY_BOOKED");
    }
  });
});

describe("past slots", () => {
  it("rejects booking a slot that already started (SLOT_IN_PAST)", () => {
    const store = memoryStore([{ id: "past-1", doctorId: "d1", locationId: "l1", start: "2026-01-01T15:00:00.000Z", end: "2026-01-01T15:30:00.000Z", status: "open" } as SlotRecord]);
    const r = createBooking(store, { doctorId: "d1", slotId: "past-1", patientName: "A", cedula: "00112345678", phone: "8095551234", email: "a@b.co", now: Date.parse("2026-01-01T15:00:00.000Z") });
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.code, "SLOT_IN_PAST");
    assert.equal(store.bookings.length, 0);
  });
});
