/**
 * In-memory appointment slots and the booking store built on them (persisted by
 * the data backend). A slot is booked atomically so two patients can never take
 * the same time.
 */
import type {
  AvailabilityException,
  Booking,
  Slot,
  SlotRecord,
} from "@doctoresrd/shared";
import type { BookingStore } from "../services/bookingService";
import type { CancellationStore } from "../services/bookingCancellation";
import {
  defaultGenerateRange,
  generateSlots,
  slotIdFor,
} from "../services/slotGeneration";
import { withRetry } from "../services/retry";
import { DEFAULT_GENERATE_DAYS, SLOT_LENGTH_MINUTES } from "../services/constants";
import {
  bookings,
  doctors,
  getDoctor,
  nextId,
} from "./fake";
import { blockCoveringSlot } from "./blockStore";
import { seedDemoInMemory } from "../config/dataMode";

/** Availability exceptions (demo rows in fake mode; loaded from Postgres in DB mode). */
export const availabilityExceptions: AvailabilityException[] = [];
const demoAvailabilityExceptions: AvailabilityException[] = [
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

if (seedDemoInMemory) availabilityExceptions.push(...demoAvailabilityExceptions);

/** Mutable slot store. Booked slots from seed bookings are pre-seeded lazily (fake mode). */
const slotsById = new Map<string, SlotRecord>();

/** Persistence hook (DB mode): replace every slot with the rows loaded from Postgres. */
export function replaceAllSlots(records: SlotRecord[]): void {
  slotsById.clear();
  for (const r of records) slotsById.set(r.id, { ...r });
}

/** Marks slots as booked for existing demo bookings. */
function seedBookedFromBookings(): void {
  for (const b of bookings) {
    if (slotsById.has(b.slotId)) continue;
    slotsById.set(b.slotId, {
      id: b.slotId,
      doctorId: b.doctorId,
      locationId: b.locationId,
      start: b.start,
      end: b.end,
      status: b.status === "confirmed" || b.status === "completed" || b.status === "no_show" ? "booked" : "open",
    });
  }
}

seedBookedFromBookings();

/** All slots. */
export function listAllSlots(): SlotRecord[] {
  return [...slotsById.values()];
}

/** A doctor's slots in a time range (optionally one location). */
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

/** Inserts or updates slots by id. */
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

/** Slot as returned by the public API. */
function toPublicSlot(s: SlotRecord): Slot {
  return {
    id: s.id,
    doctorId: s.doctorId,
    locationId: s.locationId,
    start: s.start,
    end: s.end,
    available: s.status === "open",
  };
}

/** BookingStore backed by memory. */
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
  isSlotBlocked(slot: SlotRecord) {
    return Boolean(blockCoveringSlot(slot));
  },
  createBooking(booking: Booking) {
    bookings.push(booking);
    return booking;
  },
  nextBookingId() {
    return nextId("book");
  },
};

/** Fake store for doctor-initiated cancellations. */
export const fakeCancellationStore: CancellationStore = {
  findBooking(bookingId: string) {
    return bookings.find((b) => b.id === bookingId);
  },
  saveBooking(booking: Booking) {
    const idx = bookings.findIndex((b) => b.id === booking.id);
    if (idx >= 0) bookings[idx] = booking;
    else bookings.push(booking);
    return booking;
  },
  freeSlot(booking: Booking) {
    const existing = slotsById.get(booking.slotId);
    slotsById.set(booking.slotId, {
      id: booking.slotId,
      doctorId: booking.doctorId,
      locationId: booking.locationId,
      start: existing?.start ?? booking.start,
      end: existing?.end ?? booking.end,
      status: "open",
    });
  },
};

type GenerateForDoctorOptions = {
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
 * List open slots for a public query.
 * Does not auto-regenerate — availability is owned by the doctor week grid
 * (and optional "Generar horarios"). Seeded open slots cover demos.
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

  const open = listSlotsForDoctor(doctorId, {
    locationId,
    from,
    to,
    status: "open",
  });

  // Blocked time (vacation, conference, …) is never offered to patients.
  return open.filter((s) => !blockCoveringSlot(s)).map(toPublicSlot);
}


type WeekAvailabilityInput = {
  doctorId: string;
  locationId: string;
  weekStart: Date;
  weekEnd: Date;
  enabledStarts: string[];
};

/**
 * Sync open availability for one location + week.
 * Creates missing open slots; deletes open slots not in enabledStarts.
 * Never deletes booked/blocked slots.
 */
export function setWeekAvailability(
  input: WeekAvailabilityInput
): {
  created: number;
  deleted: number;
  keptBooked: number;
  skippedBlocked: number;
  slots: SlotRecord[];
} {
  const { doctorId, locationId, weekStart, weekEnd } = input;
  const enabled = new Set(
    input.enabledStarts.map((s) => new Date(s).toISOString())
  );

  let deleted = 0;
  let keptBooked = 0;
  const inRange = listSlotsForDoctor(doctorId, {
    locationId,
    from: weekStart,
    to: weekEnd,
  });

  for (const s of inRange) {
    const key = new Date(s.start).toISOString();
    if (s.status === "open" && !enabled.has(key)) {
      slotsById.delete(s.id);
      deleted += 1;
    } else if (s.status !== "open") {
      keptBooked += 1;
    }
  }

  let created = 0;
  let skippedBlocked = 0;
  const lengthMs = SLOT_LENGTH_MINUTES * 60 * 1000;
  for (const startIso of [...enabled]) {
    const start = new Date(startIso);
    if (Number.isNaN(start.getTime())) continue;
    if (start < weekStart || start >= weekEnd) continue;
    const end = new Date(start.getTime() + lengthMs);
    const id = slotIdFor(locationId, start);
    const existing = slotsById.get(id);
    if (existing) continue;

    const overlap = listSlotsForDoctor(doctorId, { locationId }).some(
      (s) =>
        s.status !== "open" &&
        new Date(s.start).getTime() < end.getTime() &&
        new Date(s.end).getTime() > start.getTime()
    );
    if (overlap) continue;

    // Cannot open new time while the doctor has it blocked.
    if (
      blockCoveringSlot({
        doctorId,
        locationId,
        start: start.toISOString(),
        end: end.toISOString(),
      })
    ) {
      skippedBlocked += 1;
      continue;
    }

    slotsById.set(id, {
      id,
      doctorId,
      locationId,
      start: start.toISOString(),
      end: end.toISOString(),
      status: "open",
    });
    created += 1;
  }

  const slots = listSlotsForDoctor(doctorId, {
    locationId,
    from: weekStart,
    to: weekEnd,
  });
  return { created, deleted, keptBooked, skippedBlocked, slots };
}


/** Remove all slots for a location (used when deleting a consultorio). */
export function deleteSlotsForLocation(doctorId: string, locationId: string): number {
  let n = 0;
  for (const [id, s] of [...slotsById.entries()]) {
    if (s.doctorId === doctorId && s.locationId === locationId) {
      slotsById.delete(id);
      n += 1;
    }
  }
  return n;
}

/** Seed open slots from weekly hours so public booking works without lazy gen. */
function seedSlotsFromWeeklyHours(days = 21): void {
  for (const doc of doctors) {
    if (!doc.locations.length) continue;
    const from = new Date();
    const to = new Date(from.getTime() + days * 24 * 60 * 60 * 1000);
    const result = generateSlots({
      doctorId: doc.id,
      locationIds: doc.locations.map((l) => l.id),
      weeklyHours: doc.hours,
      exceptions: availabilityExceptions.filter((ex) => ex.doctorId === doc.id),
      existingSlots: listSlotsForDoctor(doc.id),
      from,
      to,
    });
    upsertSlots(result.slots.filter((s) => s.status === "open"));
  }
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
let _openSlotsSeeded = false;
/** Generates the demo open slots once. */
function ensureSeededOpenSlotsOnce(): void {
  if (_openSlotsSeeded) return;
  _openSlotsSeeded = true;
  seedSlotsFromWeeklyHours(21);
  refreshScheduleFullness(21);
}

ensureSeededOpenSlotsOnce();

/** Admin purge: drops every slot of a deleted doctor. */
export function deleteAllSlotsForDoctor(doctorId: string): number {
  let n = 0;
  for (const [id, s] of [...slotsById]) {
    if (s.doctorId === doctorId) {
      slotsById.delete(id);
      n++;
    }
  }
  return n;
}

/** Admin purge: a deleted patient's booking frees its slot again (no-op when the slot is gone). */
export function reopenSlot(slotId: string): void {
  const s = slotsById.get(slotId);
  if (s && s.status === "booked") slotsById.set(slotId, { ...s, status: "open" });
}
