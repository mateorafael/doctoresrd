/**
 * Generates bookable slots from weekly hours, minus bookings and blocks.
 */
import {
  addDaysToDateKey,
  dateKeyDayOfWeek,
  drDateKey,
  fromDrWallClock,
  type AvailabilityException,
  type SlotRecord,
  type WeeklyHours,
} from "@doctoresrd/shared";
import { SLOT_LENGTH_MINUTES } from "./constants";

/*
 * Weekly hours and exceptions are Dominican wall-clock time (openTime "09:00"
 * = 9:00 a. m. in Santo Domingo); generated slots are real UTC instants
 * (9:00 a. m. → 13:00Z). Days are Dominican calendar days, independent of the
 * server's own TZ.
 */

type GenerateSlotsInput = {
  doctorId: string;
  locationIds: string[];
  weeklyHours: WeeklyHours[];
  exceptions?: AvailabilityException[];
  /** Existing slots (any status) — used for idempotent merge. */
  existingSlots?: SlotRecord[];
  from: Date;
  to: Date;
  /** Minutes; defaults to SLOT_LENGTH_MINUTES. */
  slotLengthMinutes?: number;
};

type GenerateSlotsResult = {
  /** All open slots in range after merge (existing booked/blocked preserved). */
  slots: SlotRecord[];
  created: number;
  skippedOverlapping: number;
};

/** "HH:mm" to hours and minutes. */
function parseHm(hm: string): { h: number; m: number } {
  const [h, m] = hm.split(":").map(Number);
  return { h: h ?? 0, m: m ?? 0 };
}

/** Deterministic slot id for fake/store layer (location + start). */
export function slotIdFor(locationId: string, start: Date): string {
  return `slot-${locationId}-${start.toISOString()}`;
}

/** Whether two time ranges overlap. */
function overlaps(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number
): boolean {
  return aStart < bEnd && bStart < aEnd;
}

type DayWindow = { openTime: string; closeTime: string } | null;

/**
 * Resolve open windows for a location on a Dominican calendar day
 * ("YYYY-MM-DD", or an instant whose Dominican date is used),
 * applying AvailabilityException (block / special_hours).
 */
export function resolveDayWindows(
  locationId: string,
  doctorId: string,
  day: string | Date,
  weeklyHours: WeeklyHours[],
  exceptions: AvailabilityException[] = []
): DayWindow[] {
  const key = typeof day === "string" ? day : drDateKey(day);
  const dow = dateKeyDayOfWeek(key);

  const dayExceptions = exceptions.filter((ex) => {
    const exKey = ex.date.slice(0, 10);
    if (exKey !== key) return false;
    if (ex.doctorId !== doctorId) return false;
    // location-scoped or doctor-wide
    return !ex.locationId || ex.locationId === locationId;
  });

  if (dayExceptions.some((ex) => ex.type === "block")) {
    return [];
  }

  const special = dayExceptions.find(
    (ex) =>
      ex.type === "special_hours" &&
      ex.openTime &&
      ex.closeTime &&
      (!ex.locationId || ex.locationId === locationId)
  );
  if (special?.openTime && special.closeTime) {
    return [{ openTime: special.openTime, closeTime: special.closeTime }];
  }

  return weeklyHours
    .filter((h) => h.locationId === locationId && h.dayOfWeek === dow)
    .map((h) => ({ openTime: h.openTime, closeTime: h.closeTime }));
}

/**
 * Generate open slots from weekly hours + exceptions for a date range.
 * Idempotent-ish: does not add a new open slot that overlaps an existing
 * open/booked/blocked slot for the same location.
 */
export function generateSlots(input: GenerateSlotsInput): GenerateSlotsResult {
  const lengthMs =
    (input.slotLengthMinutes ?? SLOT_LENGTH_MINUTES) * 60 * 1000;
  const exceptions = input.exceptions ?? [];
  const existing = input.existingSlots ?? [];

  const byLocation = new Map<string, SlotRecord[]>();
  for (const s of existing) {
    const list = byLocation.get(s.locationId) ?? [];
    list.push(s);
    byLocation.set(s.locationId, list);
  }

  const createdSlots: SlotRecord[] = [];
  let created = 0;
  let skippedOverlapping = 0;

  const fromDay = drDateKey(input.from);
  const toDay = drDateKey(input.to);

  for (const locationId of input.locationIds) {
    const locExisting = byLocation.get(locationId) ?? [];
    let cursor = fromDay;

    while (cursor <= toDay) {
      const windows = resolveDayWindows(
        locationId,
        input.doctorId,
        cursor,
        input.weeklyHours,
        exceptions
      );

      for (const win of windows) {
        if (!win) continue;
        const { h: openH, m: openM } = parseHm(win.openTime);
        const { h: closeH, m: closeM } = parseHm(win.closeTime);
        const open = fromDrWallClock(cursor, openH, openM);
        const close = fromDrWallClock(cursor, closeH, closeM);

        for (
          let t = open.getTime();
          t + lengthMs <= close.getTime();
          t += lengthMs
        ) {
          const start = new Date(t);
          const end = new Date(t + lengthMs);
          if (start < input.from || end > input.to) continue;

          const conflict = locExisting.some((s) =>
            overlaps(
              start.getTime(),
              end.getTime(),
              new Date(s.start).getTime(),
              new Date(s.end).getTime()
            )
          );
          // Also check slots we already planned in this run
          const conflictNew = createdSlots.some(
            (s) =>
              s.locationId === locationId &&
              overlaps(
                start.getTime(),
                end.getTime(),
                new Date(s.start).getTime(),
                new Date(s.end).getTime()
              )
          );

          if (conflict || conflictNew) {
            skippedOverlapping += 1;
            continue;
          }

          const record: SlotRecord = {
            id: slotIdFor(locationId, start),
            doctorId: input.doctorId,
            locationId,
            start: start.toISOString(),
            end: end.toISOString(),
            status: "open",
          };
          createdSlots.push(record);
          created += 1;
        }
      }

      cursor = addDaysToDateKey(cursor, 1);
    }
  }

  // Merge: existing (all statuses) + newly created, de-dupe by id
  const merged = new Map<string, SlotRecord>();
  for (const s of existing) merged.set(s.id, s);
  for (const s of createdSlots) {
    if (!merged.has(s.id)) merged.set(s.id, s);
  }

  const slots = [...merged.values()].sort(
    (a, b) => new Date(a.start).getTime() - new Date(b.start).getTime()
  );

  return { slots, created, skippedOverlapping };
}

/** Convenience: next N days from now. */
export function defaultGenerateRange(
  days = 14,
  now: Date = new Date()
): { from: Date; to: Date } {
  const from = new Date(now);
  const to = new Date(from.getTime() + days * 24 * 60 * 60 * 1000);
  return { from, to };
}
