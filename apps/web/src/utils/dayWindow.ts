/**
 * Phone week-grid view: show a few days at a time out of a 7-day week.
 * `start` is the first visible day index (0 = Monday); the window never runs past Sunday.
 */
export const PHONE_VISIBLE_DAYS = 3;

/** First visible day of the agenda on phones. */
export function clampDayWindowStart(start: number, visible = PHONE_VISIBLE_DAYS, total = 7): number {
  const max = Math.max(0, total - visible);
  if (!Number.isFinite(start)) return 0;
  return Math.min(max, Math.max(0, Math.trunc(start)));
}

/** Indices of the visible days for a window starting at `start`. */
export function dayWindowIndices(start: number, visible = PHONE_VISIBLE_DAYS, total = 7): number[] {
  const s = clampDayWindowStart(start, visible, total);
  const n = Math.min(visible, total);
  return Array.from({ length: n }, (_, i) => s + i);
}

/** Window start that puts `dayIndex` first when possible (tapping a day in the day strip). */
export function dayWindowStartFor(dayIndex: number, visible = PHONE_VISIBLE_DAYS, total = 7): number {
  return clampDayWindowStart(dayIndex, visible, total);
}

/**
 * Where the window should start when a week is shown: today's weekday for the current week
 * (so past days are off-screen), otherwise Monday.
 */
export function initialDayWindowStart(
  weekStartMs: number,
  nowMs: number,
  visible = PHONE_VISIBLE_DAYS
): number {
  const dayMs = 24 * 60 * 60 * 1000;
  const idx = Math.floor((nowMs - weekStartMs) / dayMs);
  if (idx < 0 || idx > 6) return 0;
  return dayWindowStartFor(idx, visible);
}
