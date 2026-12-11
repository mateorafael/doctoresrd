/**
 * Schedule block form helpers.
 */
import type { Lang } from "../i18n/dict";
import type { ScheduleBlock, ScheduleBlockRequest } from "../types";
import { formatDrDate, formatDrTime, scheduleBlockIntervals } from "./drTime";

/**
 * Which week-grid cells a doctor block covers. Block dates / hours are
 * Dominican wall-clock time, and the intervals come from the shared rules
 * (packages/shared/src/scheduleBlocks.ts): a 9:00–12:00 block on 2026-10-05
 * covers 13:00Z–16:00Z, i.e. exactly the 9:00–11:30 a. m. cells.
 */

function parseDate(raw: string | null | undefined): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(raw ?? "").trim());
  if (!m) return NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** "HH:mm" to minutes, NaN when invalid. */
function parseTime(raw: string | null | undefined): number {
  const m = /^([01]\d|2[0-4]):([0-5]\d)$/.exec(String(raw ?? "").trim());
  if (!m) return NaN;
  return Number(m[1]) * 60 + Number(m[2]);
}

type BlockShape = Pick<
  ScheduleBlock,
  "locationId" | "startDate" | "endDate" | "allDay" | "startTime" | "endTime"
>;

/** Blocked [start, end) instants (ms), one per day — see scheduleBlockIntervals. */
export function blockIntervals(block: BlockShape): Array<[number, number]> {
  return scheduleBlockIntervals(block);
}

/** Block covering [startIso, startIso + minutes) at a location, if any. */
export function findBlockForCell<B extends BlockShape>(
  blocks: B[],
  locationId: string,
  startIso: string,
  minutes = 30
): B | undefined {
  const a = new Date(startIso).getTime();
  if (Number.isNaN(a)) return undefined;
  const b = a + minutes * 60_000;
  return blocks.find(
    (blk) =>
      (!blk.locationId || blk.locationId === locationId) &&
      blockIntervals(blk).some(([s, e]) => a < e && s < b)
  );
}

/** Half-hour HH:mm options for the from/to selects (07:00 … 20:00). */
export function blockTimeOptions(fromHour = 7, toHour = 20): string[] {
  const out: string[] = [];
  for (let h = fromHour; h <= toHour; h++) {
    for (const m of [0, 30]) {
      if (h === toHour && m > 0) break;
      out.push(`${h < 10 ? `0${h}` : h}:${m === 0 ? "00" : "30"}`);
    }
  }
  return out;
}

/** Block form state. */
export type BlockFormState = {
  startDate: string;
  endDate: string;
  allDay: boolean;
  startTime: string;
  endTime: string;
  locationId: string;
  note: string;
};

type BlockFormError = "blockErrDates" | "blockErrDateOrder" | "blockErrTimeOrder";

/** Client-side validation (server re-validates). */
export function validateBlockForm(f: BlockFormState): BlockFormError | null {
  const s = parseDate(f.startDate);
  const e = parseDate(f.endDate || f.startDate);
  if (Number.isNaN(s) || Number.isNaN(e)) return "blockErrDates";
  if (e < s) return "blockErrDateOrder";
  if (!f.allDay) {
    const a = parseTime(f.startTime);
    const b = parseTime(f.endTime);
    if (Number.isNaN(a) || Number.isNaN(b) || b <= a) return "blockErrTimeOrder";
  }
  return null;
}

/** API request from the form. */
export function toBlockRequest(f: BlockFormState): ScheduleBlockRequest {
  return {
    startDate: f.startDate,
    endDate: f.endDate || f.startDate,
    allDay: f.allDay,
    ...(f.allDay ? {} : { startTime: f.startTime, endTime: f.endTime }),
    ...(f.locationId ? { locationId: f.locationId } : {}),
    ...(f.note.trim() ? { note: f.note.trim() } : {}),
  };
}

/** "lun, 5 oct 2026" for a YYYY-MM-DD (a Dominican calendar date, no shift). */
function formatBlockDate(ymd: string, lang: Lang): string {
  return formatDrDate(ymd, lang, "weekday");
}

/** Human summary: dates + "Todo el día" / "9:00 a. m. – 12:00 p. m.". */
export function formatBlockSummary(
  block: BlockShape,
  lang: Lang,
  allDayLabel: string
): { dates: string; hours: string } {
  const dates =
    block.startDate === block.endDate
      ? formatBlockDate(block.startDate, lang)
      : `${formatBlockDate(block.startDate, lang)} – ${formatBlockDate(block.endDate, lang)}`;
  const end = block.endTime === "24:00" ? "00:00" : String(block.endTime);
  const hours = block.allDay
    ? allDayLabel
    : `${formatDrTime(String(block.startTime), lang)} – ${formatDrTime(end, lang)}`;
  return { dates, hours };
}
