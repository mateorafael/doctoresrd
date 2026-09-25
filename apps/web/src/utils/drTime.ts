/**
 * Dominican Republic time for the web app — re-exported from the ONE source of
 * truth in packages/shared/src/drTime.ts (imported as source so the Vite /
 * Vercel build does not need a prebuilt @doctoresrd/shared).
 *
 * Convention: instants are UTC ISO strings; every time shown or picked in the
 * UI is Dominican wall-clock time (America/Santo_Domingo, UTC-4, no DST),
 * whatever the browser's own time zone. 9:00 a. m. in the grid = 13:00Z.
 */
export {
  DR_TIME_ZONE,
  DR_UTC_OFFSET_MINUTES,
  isValidInstant,
  parseDateKey,
  parseHm,
  toDrWallClock,
  fromDrWallClock,
  drWallClockToIso,
  drDateKey,
  drTodayKey,
  addDaysToDateKey,
  dateKeyDayOfWeek,
  drWeekStartMonday,
  drDayStart,
  dateKeyFromInput,
  formatDrTime,
  formatDrDate,
  formatDrDateTime,
} from "../../../../packages/shared/src/drTime";
export type {
  DrLang,
  DrWallClock,
  DrDateStyle,
  InstantInput,
} from "../../../../packages/shared/src/drTime";
export {
  isUpcomingBooking,
  bookingGroup,
  partitionBookings,
  sortBookingsForList,
} from "../../../../packages/shared/src/bookingOrder";
export type { BookingGroup } from "../../../../packages/shared/src/bookingOrder";
export { scheduleBlockIntervals } from "../../../../packages/shared/src/scheduleBlocks";
