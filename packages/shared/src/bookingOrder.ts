/**
 * "Mis reservas" ordering: upcoming appointments first (soonest first), then
 * past and cancelled ones (most recent first).
 */

export type BookingOrderShape = {
  status: string;
  start: string;
  end?: string;
};

/** Upcoming or past. */
export type BookingGroup = "upcoming" | "past";

/** ISO to ms (0 when missing). */
function ms(iso: string | undefined): number {
  const t = iso ? new Date(iso).getTime() : NaN;
  return Number.isFinite(t) ? t : NaN;
}

/** Still-active booking whose appointment has not ended yet. */
export function isUpcomingBooking(b: BookingOrderShape, now: Date = new Date()): boolean {
  if (b.status !== "confirmed" && b.status !== "pending") return false;
  const start = ms(b.start);
  if (Number.isNaN(start)) return false;
  const end = ms(b.end);
  return (Number.isNaN(end) ? start : end) > now.getTime();
}

/** Group of a booking. */
export function bookingGroup(b: BookingOrderShape, now: Date = new Date()): BookingGroup {
  return isUpcomingBooking(b, now) ? "upcoming" : "past";
}

/**
 * Split bookings into { upcoming (soonest first), past (most recent first) }.
 * Cancelled bookings always go to `past`, whatever their date.
 */
export function partitionBookings<B extends BookingOrderShape>(
  list: readonly B[],
  now: Date = new Date()
): { upcoming: B[]; past: B[] } {
  const upcoming: B[] = [];
  const past: B[] = [];
  for (const b of list) (isUpcomingBooking(b, now) ? upcoming : past).push(b);
  const key = (b: B) => {
    const t = ms(b.start);
    return Number.isNaN(t) ? 0 : t;
  };
  upcoming.sort((a, b) => key(a) - key(b));
  past.sort((a, b) => key(b) - key(a));
  return { upcoming, past };
}

/** Flat order used by the API: upcoming (soonest first), then past (latest first). */
export function sortBookingsForList<B extends BookingOrderShape>(
  list: readonly B[],
  now: Date = new Date()
): B[] {
  const { upcoming, past } = partitionBookings(list, now);
  return [...upcoming, ...past];
}
