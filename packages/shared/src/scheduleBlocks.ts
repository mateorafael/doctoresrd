/**
 * Doctor schedule blocks ("Bloquear horario"): vacation, conference, or a
 * range of hours repeated on every day of a date range. Blocked time is never
 * offered to patients, and the doctor cannot open slots inside it.
 *
 * Dates and hours are Dominican wall-clock time (America/Santo_Domingo,
 * UTC-4, see drTime.ts), like the week grid: a block from 9:00 to 12:00 on
 * 2026-10-05 covers the instants 2026-10-05T13:00Z–16:00Z, i.e. exactly the
 * 9:00–11:30 a. m. cells, whatever the viewer's own time zone.
 */
import { fromDrWallClock } from "./drTime";

/** Schedule block. */
export type ScheduleBlock = {
  id: string;
  doctorId: string;
  /** Undefined / null = all of the doctor's practice locations. */
  locationId?: string | null;
  /** First blocked day, YYYY-MM-DD (inclusive). */
  startDate: string;
  /** Last blocked day, YYYY-MM-DD (inclusive). */
  endDate: string;
  /** true = whole day; false = only [startTime, endTime) on each day. */
  allDay: boolean;
  /** HH:mm (24h) when allDay = false. */
  startTime?: string | null;
  /** HH:mm (24h) when allDay = false; "24:00" allowed for end of day. */
  endTime?: string | null;
  /** Private note for the doctor (never shown to patients). */
  note?: string | null;
  createdAt: string;
};

/** Block input. */
export type ScheduleBlockInput = {
  locationId?: string | null;
  startDate: string;
  endDate: string;
  allDay: boolean;
  startTime?: string | null;
  endTime?: string | null;
  note?: string | null;
};

/** Block validation errors. */
export type ScheduleBlockErrorCode =
  | "BLOCK_INVALID_DATE"
  | "BLOCK_DATE_ORDER"
  | "BLOCK_RANGE_TOO_LONG"
  | "BLOCK_INVALID_TIME"
  | "BLOCK_TIME_ORDER"
  | "BLOCK_IN_PAST"
  | "LOCATION_NOT_FOUND";

/** Longest allowed block (days, inclusive). */
export const MAX_SCHEDULE_BLOCK_DAYS = 366;
/** Max note length. */
export const MAX_SCHEDULE_BLOCK_NOTE_LENGTH = 200;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-4]):([0-5]\d)$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Parse YYYY-MM-DD to the UTC midnight timestamp; NaN when invalid. */
export function parseBlockDate(raw: unknown): number {
  if (typeof raw !== "string") return NaN;
  const m = DATE_RE.exec(raw.trim());
  if (!m) return NaN;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const t = Date.UTC(y, mo - 1, d);
  const check = new Date(t);
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== mo - 1 ||
    check.getUTCDate() !== d
  ) {
    return NaN;
  }
  return t;
}

/** Parse HH:mm to minutes after midnight (0–1440); NaN when invalid. */
export function parseBlockTime(raw: unknown): number {
  if (typeof raw !== "string") return NaN;
  const m = TIME_RE.exec(raw.trim());
  if (!m) return NaN;
  const mins = Number(m[1]) * 60 + Number(m[2]);
  return mins > 24 * 60 ? NaN : mins;
}

/** Validation result. */
export type ValidateScheduleBlockResult =
  | { ok: true; value: ScheduleBlockInput }
  | { ok: false; code: ScheduleBlockErrorCode; error: string };

/**
 * Normalize + validate a block request body.
 * `locationIds` = the doctor's practice locations; `today` = YYYY-MM-DD.
 */
export function validateScheduleBlockInput(
  raw: unknown,
  opts: { locationIds: string[]; today?: string }
): ValidateScheduleBlockResult {
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const startDate = typeof body.startDate === "string" ? body.startDate.trim() : "";
  const endDateRaw =
    typeof body.endDate === "string" && body.endDate.trim() ? body.endDate.trim() : startDate;
  const start = parseBlockDate(startDate);
  const end = parseBlockDate(endDateRaw);
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return { ok: false, code: "BLOCK_INVALID_DATE", error: "Fecha inválida (usa AAAA-MM-DD)." };
  }
  if (end < start) {
    return {
      ok: false,
      code: "BLOCK_DATE_ORDER",
      error: "La fecha final debe ser igual o posterior a la inicial.",
    };
  }
  if ((end - start) / DAY_MS + 1 > MAX_SCHEDULE_BLOCK_DAYS) {
    return {
      ok: false,
      code: "BLOCK_RANGE_TOO_LONG",
      error: `Un bloqueo puede durar como máximo ${MAX_SCHEDULE_BLOCK_DAYS} días.`,
    };
  }
  if (opts.today) {
    const today = parseBlockDate(opts.today);
    if (!Number.isNaN(today) && end < today) {
      return { ok: false, code: "BLOCK_IN_PAST", error: "No puedes bloquear fechas pasadas." };
    }
  }

  const allDay = body.allDay === undefined ? true : body.allDay === true || body.allDay === "true";
  let startTime: string | null = null;
  let endTime: string | null = null;
  if (!allDay) {
    const s = parseBlockTime(body.startTime);
    const e = parseBlockTime(body.endTime);
    if (Number.isNaN(s) || Number.isNaN(e)) {
      return { ok: false, code: "BLOCK_INVALID_TIME", error: "Hora inválida (usa HH:mm)." };
    }
    if (e <= s) {
      return {
        ok: false,
        code: "BLOCK_TIME_ORDER",
        error: "La hora final debe ser posterior a la inicial.",
      };
    }
    startTime = String(body.startTime).trim();
    endTime = String(body.endTime).trim();
  }

  const locRaw = body.locationId;
  let locationId: string | null = null;
  if (typeof locRaw === "string" && locRaw.trim() && locRaw.trim() !== "all") {
    locationId = locRaw.trim();
    if (!opts.locationIds.includes(locationId)) {
      return { ok: false, code: "LOCATION_NOT_FOUND", error: "Consultorio no encontrado." };
    }
  }

  const note =
    typeof body.note === "string" && body.note.trim()
      ? body.note.trim().slice(0, MAX_SCHEDULE_BLOCK_NOTE_LENGTH)
      : null;

  return {
    ok: true,
    value: {
      locationId,
      startDate,
      endDate: endDateRaw,
      allDay,
      startTime,
      endTime,
      note,
    },
  };
}

/**
 * Blocked [start, end) intervals as real instants (ms) — one per day of the
 * block. Days start at 00:00 Dominican time (04:00Z).
 */
export function scheduleBlockIntervals(
  block: Pick<ScheduleBlock, "startDate" | "endDate" | "allDay" | "startTime" | "endTime">
): Array<[number, number]> {
  const start = parseBlockDate(block.startDate);
  const end = parseBlockDate(block.endDate);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return [];
  const firstDay = fromDrWallClock(block.startDate.trim()).getTime();
  const lastDay = fromDrWallClock(block.endDate.trim()).getTime();
  if (block.allDay) return [[firstDay, lastDay + DAY_MS]];
  const s = parseBlockTime(block.startTime);
  const e = parseBlockTime(block.endTime);
  if (Number.isNaN(s) || Number.isNaN(e) || e <= s) return [];
  const out: Array<[number, number]> = [];
  for (let day = firstDay; day <= lastDay; day += DAY_MS) {
    out.push([day + s * 60_000, day + e * 60_000]);
  }
  return out;
}

/** Whether the block applies to a practice location (null = all locations). */
export function scheduleBlockAppliesToLocation(
  block: Pick<ScheduleBlock, "locationId">,
  locationId: string
): boolean {
  return !block.locationId || block.locationId === locationId;
}

/** True when [start, end) at `locationId` overlaps the block. */
export function scheduleBlockCovers(
  block: Pick<
    ScheduleBlock,
    "locationId" | "startDate" | "endDate" | "allDay" | "startTime" | "endTime"
  >,
  item: { locationId: string; start: string; end: string }
): boolean {
  if (!scheduleBlockAppliesToLocation(block, item.locationId)) return false;
  const a = new Date(item.start).getTime();
  const b = new Date(item.end).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return false;
  return scheduleBlockIntervals(block).some(([s, e]) => a < e && s < b);
}

/** First block covering the slot / booking, if any. */
export function findCoveringBlock<
  B extends Pick<
    ScheduleBlock,
    "locationId" | "startDate" | "endDate" | "allDay" | "startTime" | "endTime"
  >,
>(blocks: B[], item: { locationId: string; start: string; end: string }): B | undefined {
  return blocks.find((b) => scheduleBlockCovers(b, item));
}

/** Last instant covered by the block (ms) — for "upcoming" filtering. */
export function scheduleBlockEndsAt(
  block: Pick<ScheduleBlock, "startDate" | "endDate" | "allDay" | "startTime" | "endTime">
): number {
  const iv = scheduleBlockIntervals(block);
  return iv.length ? iv[iv.length - 1]![1] : NaN;
}
