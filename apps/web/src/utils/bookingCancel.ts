/**
 * Booking status texts.
 */
import type { DictKey } from "../i18n/dict";
import type { Booking, CancelBookingResult } from "../types";

/** Only upcoming, still-active bookings can be cancelled by the doctor. */
export function isBookingCancellable(
  b: Pick<Booking, "status" | "start">,
  now: Date = new Date()
): boolean {
  if (b.status !== "confirmed" && b.status !== "pending") return false;
  const start = new Date(b.start);
  return !Number.isNaN(start.getTime()) && start > now;
}

/** Text key of a booking status. */
export function bookingStatusKey(status: Booking["status"] | string): DictKey | null {
  switch (status) {
    case "pending":
      return "bookingStatusPending";
    case "confirmed":
      return "bookingStatusConfirmed";
    case "cancelled":
    case "canceled":
      return "bookingStatusCancelled";
    case "no_show":
      return "bookingStatusNoShow";
    case "completed":
      return "bookingStatusCompleted";
    default:
      return null;
  }
}

/** Message shown after a successful cancel, depending on whether the email went out. */
export function cancelResultMessageKey(
  res: Pick<CancelBookingResult, "emailSent" | "emailError">
): DictKey {
  if (res.emailSent) return "bookingCancelledEmailSent";
  if (res.emailError === "not_configured") return "bookingCancelledEmailNotConfigured";
  return "bookingCancelledEmailFailed";
}

/** Replace {placeholders} in a dictionary string. */
export function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);
}

/**
 * After a successful cancel from Mis reservas the freed slot must show as open again right away:
 * reload the schedule blocks and bump the week grid's reloadKey so it refetches its slots.
 */
export function refreshAfterCancel(deps: {
  reloadBlocks: () => void;
  bumpGridReloadKey: () => void;
}): void {
  deps.reloadBlocks();
  deps.bumpGridReloadKey();
}
