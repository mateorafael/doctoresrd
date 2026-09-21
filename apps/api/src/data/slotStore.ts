import type {
  AvailabilityException,
  Booking,
  Slot,
  SlotRecord,
} from "@doctoresrd/shared";
import type { BookingStore } from "../services/bookingService";
import {
  defaultGenerateRange,
  generateSlots,
} from "../services/slotGeneration";
import { withRetry } from "../services/retry";
import { DEFAULT_GENERATE_DAYS } from "../services/constants";
import {
  bookings,
  doctors,
  getDoctor,
  nextId,
} from "./fake";

/** In-memory availability exceptions for the fake layer. */
export const availabilityExceptions: AvailabilityException[] = [
  {
    id: "ex-1",
    doctorId: "doc-1",
    locationId: "loc-1",
    date: "2026-09-25",
    type: "block",
    note: "Holiday — clinic closed",
  },
  {
    id: "ex-2",
    doctorId: "doc-2",
    locationId: "loc-3",
    date: "2026-09-28",
    type: "special_hours",
    openTime: "10:00",
    closeTime: "12:00",
    note: "Half day",
  },
];

/** Mutable slot store (fake). Booked slots from seed bookings are pre-seeded lazily. */
const slotsById = new Map<string, SlotRecord>();

function seedBookedFromBookings(): void {
  for (const b of bookings) {
    if (slotsById.has(b.slotId)) continue;
    slotsById.set(b.slotId, {
      id: b.slotId,
      doctorId: b.doctorId,
      locationId: b.locationId,
      start: b.start,
      end: b.end,
      status: b.status === "confirmed" || b.status === "completed" ? "booked" : "open",
    });
  }
}

seedBookedFromBookings();

export function listAllSlots(): SlotRecord[] {
  return [...slotsById.values()];
}

export function listSlotsForDoctor(
  doctorId: string,
  opts: {
    locationId?: string;
    from?: Date;
    to?: Date;
    status?: SlotRecord["status"];
  } = {}
): SlotRecord[] {
  return listAllSlots().filter((s) => {
    if (s.doctorId !== doctorId) return false;
    if (opts.locationId && s.locationId !== opts.locationId) return false;
    if (opts.status && s.status !== opts.status) return false;
    if (opts.from && new Date(s.end) <= opts.from) return false;
    if (opts.to && new Date(s.start) >= opts.to) return false;
    return true;
  });
}

export function upsertSlots(records: SlotRecord[]): void {
  for (const r of records) {
    const existing = slotsById.get(r.id);
    if (existing && existing.status !== "open") {
      // Never overwrite booked/blocked with a regenerated open slot
      continue;
    }
    if (existing) continue;
    slotsById.set(r.id, { ...r });
  }
}

export function toPublicSlot(s: SlotRecord): Slot {
  return {
    id: s.id,
    doctorId: s.doctorId,
    locationId: s.locationId,
    start: s.start,
    end: s.end,
    available: s.status === "open",
  };
}

export const fakeBookingStore: BookingStore = {
  findSlot(slotId: string) {
    return slotsById.get(slotId);
  },
  markSlotBooked(slotId: string) {
    const s = slotsById.get(slotId);
    if (!s) return undefined;
    if (s.status !== "open") return s;
    const updated: SlotRecord = { ...s, status: "booked" };
    slotsById.set(slotId, updated);
    return updated;
  },
  createBooking(booking: Booking) {
    bookings.push(booking);
    return booking;
  },
  nextBookingId() {
    return nextId("book");
  },
};

export type GenerateForDoctorOptions = {
  doctorId: string;
  locationId?: string;
  from?: Date;
  to?: Date;
  days?: number;
};

/**
 * Run slot generation for a doctor against the fake store (with one retry).
 */
export async function generateSlotsForDoctor(
  opts: GenerateForDoctorOptions
): Promise<{
  created: number;
  skippedOverlapping: number;
  slots: SlotRecord[];
}> {
  const doc = getDoctor(opts.doctorId);
  if (!doc) {
    return { created: 0, skippedOverlapping: 0, slots: [] };
  }

  const range =
    opts.from && opts.to
      ? { from: opts.from, to: opts.to }
      : defaultGenerateRange(opts.days ?? DEFAULT_GENERATE_DAYS);

  const locationIds = opts.locationId
    ? doc.locations.filter((l) => l.id === opts.locationId).map((l) => l.id)
    : doc.locations.map((l) => l.id);

  const existing = listSlotsForDoctor(opts.doctorId, {
    locationId: opts.locationId,
  });

  const exceptions = availabilityExceptions.filter(
    (ex) => ex.doctorId === opts.doctorId
  );

  const result = await withRetry(
    () =>
      generateSlots({
        doctorId: opts.doctorId,
        locationIds,
        weeklyHours: doc.hours,
        exceptions,
        existingSlots: existing,
        from: range.from,
        to: range.to,
      }),
    { retries: 1, delayMs: 10 }
  );

  upsertSlots(result.slots.filter((s) => s.status === "open"));
  // Re-read after upsert
  const slots = listSlotsForDoctor(opts.doctorId, {
    locationId: opts.locationId,
    from: range.from,
    to: range.to,
  });

  return {
    created: result.created,
    skippedOverlapping: result.skippedOverlapping,
    slots,
  };
}

/**
 * Ensure slots exist for the query range; regenerate when empty.
 */
export async function ensureSlotsForQuery(
  doctorId: string,
  locationId: string | undefined,
  fromIso: string | undefined,
  toIso: string | undefined
): Promise<Slot[]> {
  const from = fromIso ? new Date(fromIso) : new Date();
  const to = toIso
    ? new Date(toIso)
    : new Date(from.getTime() + DEFAULT_GENERATE_DAYS * 24 * 60 * 60 * 1000);

  let open = listSlotsForDoctor(doctorId, {
    locationId,
    from,
    to,
    status: "open",
  });

  if (open.length === 0) {
    await generateSlotsForDoctor({ doctorId, locationId, from, to });
    open = listSlotsForDoctor(doctorId, {
      locationId,
      from,
      to,
      status: "open",
    });
  }

  return open.map(toPublicSlot);
}

/** Recompute scheduleFullness on doctor profiles from near-term slots. */
export function refreshScheduleFullness(days = DEFAULT_GENERATE_DAYS): void {
  const now = new Date();
  const to = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  for (const doc of doctors) {
    const near = listSlotsForDoctor(doc.id, { from: now, to });
    if (near.length === 0) {
      // keep seeded fullness until slots are generated
      continue;
    }
    const booked = near.filter((s) => s.status === "booked").length;
    doc.scheduleFullness = Math.min(1, Math.max(0, booked / near.length));
  }
}

/** Test helper: clear generated open slots (keeps booked seed). */
export function resetOpenSlotsForTests(): void {
  for (const [id, s] of [...slotsById.entries()]) {
    if (s.status === "open") slotsById.delete(id);
  }
}
