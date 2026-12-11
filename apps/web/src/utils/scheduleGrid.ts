/**
 * Pure helpers behind ScheduleWeekGrid (doctor schedule + patient booking).
 *
 * Rows and days are Dominican wall-clock time (America/Santo_Domingo, UTC-4),
 * whatever the browser's own time zone. Each cell's key is the real UTC
 * instant of that wall-clock time: the 9:00 a. m. row on 2026-10-05 is
 * "2026-10-05T13:00:00.000Z", which is exactly what the API stores and what
 * "Mis reservas", emails and Google Calendar show back as 9:00 a. m.
 */
import type { Lang } from "../i18n/dict";
import {
  addDaysToDateKey,
  drDateKey,
  drDayStart,
  drWallClockToIso,
  drWeekStartMonday,
  formatDrTime,
  isValidInstant,
  toDrWallClock,
} from "./drTime";

/** Grid row length in minutes. */
export const SLOT_MINUTES = 30;
const HOUR_START = 7; // 7:00 a. m.
const HOUR_END = 20; // last slot ends at 8:00 p. m. → last start 7:30 p. m.

/** Two-digit padding. */
function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

type GridRow = { hour: number; minute: number; hm: string; label: string };

/** Half-hour rows 7:00 a. m. … 7:30 p. m. (Dominican time) with 12-hour labels. */
export function gridRows(lang: Lang): GridRow[] {
  const rows: GridRow[] = [];
  for (let h = HOUR_START; h < HOUR_END; h++) {
    for (let m = 0; m < 60; m += SLOT_MINUTES) {
      const hm = `${pad2(h)}:${pad2(m)}`;
      rows.push({ hour: h, minute: m, hm, label: formatDrTime(hm, lang) });
    }
  }
  return rows;
}

/** Monday (YYYY-MM-DD, Dominican calendar) of the week containing `now`. */
export function currentGridWeekStart(now: Date = new Date()): string {
  return drWeekStartMonday(now);
}

/** Same weekday `weeks` weeks later / earlier. */
export function shiftGridWeek(weekStart: string, weeks: number): string {
  return addDaysToDateKey(weekStart, weeks * 7);
}

type GridWeek = {
  /** Monday, YYYY-MM-DD */
  weekStart: string;
  /** Mon … Sun, YYYY-MM-DD (Dominican calendar days) */
  days: string[];
  /** Instant of Monday 00:00 Dominican time (for API range queries). */
  from: string;
  /** Instant of next Monday 00:00 Dominican time. */
  to: string;
};

/** Days and rows of a grid week. */
export function gridWeek(weekStart: string): GridWeek {
  return {
    weekStart,
    days: Array.from({ length: 7 }, (_, i) => addDaysToDateKey(weekStart, i)),
    from: drDayStart(weekStart).toISOString(),
    to: drDayStart(addDaysToDateKey(weekStart, 7)).toISOString(),
  };
}

/** UTC instant (ISO) of a grid cell: day YYYY-MM-DD at hour:minute Dominican time. */
export function gridCellStartIso(day: string, hour: number, minute: number): string {
  return drWallClockToIso(day, hour, minute);
}

/** Normalised cell key for a slot start coming from the API. */
export function slotCellKey(startIso: string): string | null {
  return isValidInstant(startIso) ? new Date(startIso).toISOString() : null;
}

/** Which grid cell (Dominican day + HH:mm) an instant falls in. */
export function gridCellOf(iso: string): { day: string; hm: string } | null {
  if (!isValidInstant(iso)) return null;
  const w = toDrWallClock(iso);
  return { day: w.date, hm: w.time };
}

/** Number of keys (slot-start ISO) per grid day, excluding `exclude`. */
export function countByGridDay(
  days: string[],
  keys: Iterable<string>,
  exclude: ReadonlySet<string> = new Set()
): number[] {
  const counts = new Map<string, number>();
  for (const k of keys) {
    if (exclude.has(k) || !isValidInstant(k)) continue;
    const d = drDateKey(k);
    counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  return days.map((d) => counts.get(d) ?? 0);
}
