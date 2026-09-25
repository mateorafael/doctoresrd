import { Router, type Request, type Response } from "express";
import { getDoctor } from "../data/fake";
import { fakeCancellationStore } from "../data/slotStore";
import { requireDoctorAuth } from "../middleware/auth";
import { getPrimaryFrontendUrl } from "../config/origins";
import {
  cancelBooking,
  type CancellationStore,
} from "../services/bookingCancellation";
import { buildCancellationEmail } from "../services/bookingEmails";
import { removeCalendarEventForBooking } from "../services/googleCalendar";
import { sendMail } from "../services/mail";

export type CancelBookingResponse = {
  booking: import("@doctoresrd/shared").Booking;
  emailSent: boolean;
  /** Why the patient email was not sent (cancellation still succeeded). */
  emailError?: "not_configured" | "invalid_recipient" | "send_failed";
  calendar: Awaited<ReturnType<typeof removeCalendarEventForBooking>>;
};

let store: CancellationStore = fakeCancellationStore;

/** Test hook: swap the cancellation store. */
export function setCancellationStoreForTests(next: CancellationStore | null): void {
  store = next ?? fakeCancellationStore;
}

function locationText(doctorId: string, locationId: string): string | undefined {
  const loc = getDoctor(doctorId)?.locations.find((l) => l.id === locationId);
  if (!loc) return undefined;
  return [loc.name, loc.address, loc.city].filter(Boolean).join(", ") || undefined;
}

export async function cancelBookingHandler(req: Request, res: Response): Promise<void> {
  const doctorId = req.auth!.sub;
  const result = cancelBooking(store, {
    bookingId: String(req.params.id),
    doctorId,
    reason: req.body?.reason,
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error, code: result.code });
    return;
  }
  const booking = result.booking;
  const doc = getDoctor(booking.doctorId);
  const frontend = getPrimaryFrontendUrl().replace(/\/$/, "");

  const [mail, calendar] = await Promise.all([
    sendMail(
      buildCancellationEmail({
        to: booking.email,
        patientName: booking.patientName,
        doctorName: doc?.name ?? "Tu médico",
        start: booking.start,
        location: locationText(booking.doctorId, booking.locationId),
        reason: booking.cancellationReason,
        rebookUrl: `${frontend}/doctors/${encodeURIComponent(booking.doctorId)}`,
      })
    ),
    removeCalendarEventForBooking(booking),
  ]);

  const body: CancelBookingResponse = {
    booking,
    emailSent: mail.sent,
    ...(mail.sent ? {} : { emailError: mail.reason }),
    calendar,
  };
  res.json(body);
}

export const bookingCancelRouter = Router();

/** POST /doctors/me/bookings/:id/cancel { reason?: string } */
bookingCancelRouter.post("/me/bookings/:id/cancel", requireDoctorAuth, (req, res) => {
  void cancelBookingHandler(req, res).catch(() => {
    if (!res.headersSent) {
      res.status(500).json({ error: "Cancel failed", code: "CANCEL_ERROR" });
    }
  });
});
