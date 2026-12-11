/**
 * Date and time formatting in Dominican time.
 */
import type { Lang } from "../i18n/dict";
import { formatDrDate, formatDrDateTime, formatDrTime } from "./drTime";

/**
 * 12-hour clock in Dominican Republic time ("9:00 a. m." / "9:00 AM").
 * ISO instants are shown in America/Santo_Domingo whatever the browser's time
 * zone; "HH:mm" values (grid rows, weekly hours, block hours) are already
 * Dominican wall-clock and are formatted as-is. Display only.
 */
export function formatTime(isoOrHHMM: string, lang: Lang): string {
  return formatDrTime(isoOrHHMM, lang);
}

/** Date + 12-hour time in Dominican time: "5 oct 2026, 9:00 a. m.". */
export function formatDateTime(iso: string, lang: Lang): string {
  return formatDrDateTime(iso, lang);
}

/** Dominican calendar date of an instant or YYYY-MM-DD: "5 oct 2026". */
export function formatDate(isoOrDateKey: string, lang: Lang): string {
  return formatDrDate(isoOrDateKey, lang);
}
