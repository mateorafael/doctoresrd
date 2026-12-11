/**
 * Cancels a booking with its cancel token (link in the confirmation email).
 */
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
import { sendMail, type MailResult } from "../services/mail";
import { recordEvent } from "../observability/events";
import { formatDrDateTime } from "@doctoresrd/shared";

/** Cancellation result. */
export type CancelBookingResponse = {
  booking: import("@doctoresrd/shared").Booking;
  emailSent: boolean;
  /** Why the patient email was not sent (cancellation still succeeded). */
  emailError?: "not_configured" | "invalid_recipient" | "send_failed";
  calendar: Awaited<ReturnType<typeof removeCalendarEventForBooking>>;
};

const store: CancellationStore = fakeCancellationStore;


/** Address of a doctor's location. */
function locationText(doctorId: string, locationId: string): string | undefined {
  const loc = getDoctor(doctorId)?.locations.find((l) => l.id === locationId);
  if (!loc) return undefined;
  return [loc.name, loc.address, loc.city].filter(Boolean).join(", ") || undefined;
}

/** Current cancellation store (fake by default; swappable in tests). */
export function getCancellationStore(): CancellationStore {
  return store;
}

/** Data for the cancellation emails. */
export type CancellationNotice = Omit<CancelBookingResponse, "booking">;

/**
 * After a doctor cancellation: email the patient (when mail is configured)
 * and remove the Google Calendar event. Never throws.
 */
export async function notifyBookingCancelled(
  booking: import("@doctoresrd/shared").Booking
): Promise<CancellationNotice> {
  const doc = getDoctor(booking.doctorId);
  const frontend = getPrimaryFrontendUrl().replace(/\/$/, "");

  const [mail, calendar] = await Promise.all([
    sendMail({
      doctorId: booking.doctorId,
      ...buildCancellationEmail({
        to: booking.email,
        patientName: booking.patientName,
        doctorName: doc?.name ?? "Tu médico",
        start: booking.start,
        location: locationText(booking.doctorId, booking.locationId),
        reason: booking.cancellationReason,
        rebookUrl: `${frontend}/doctors/${encodeURIComponent(booking.doctorId)}`,
      }),
    }).catch((): MailResult => ({ sent: false, reason: "send_failed" })),
    removeCalendarEventForBooking(booking),
  ]);

  return {
    emailSent: mail.sent,
    ...(mail.sent ? {} : { emailError: mail.reason }),
    calendar,
  };
}

/** Validates the token and cancels. */
async function cancelBookingHandler(req: Request, res: Response): Promise<void> {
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
  recordEvent({
    type: "booking.cancelled",
    summary: `${doc?.name ?? booking.doctorId} canceló la cita del ${formatDrDateTime(booking.start, "es")}`,
    doctorId: booking.doctorId,
    details: {
      bookingId: booking.id,
      slotId: booking.slotId,
      start: booking.start,
      hasReason: Boolean(booking.cancellationReason),
    },
  });
  const notice = await notifyBookingCancelled(booking);
  const body: CancelBookingResponse = { booking, ...notice };
  res.json(body);
}

/** Booking cancellation routes. */
export const bookingCancelRouter = Router();

/** POST /doctors/me/bookings/:id/cancel { reason?: string } */
bookingCancelRouter.post("/me/bookings/:id/cancel", requireDoctorAuth, (req, res) => {
  void cancelBookingHandler(req, res).catch((err) => {
    recordEvent({
      type: "error.unhandled",
      summary: "Error inesperado al cancelar una cita",
      doctorId: req.auth?.sub ?? null,
      details: { message: err instanceof Error ? err.message : String(err) },
    });
    res.locals.eventRecorded = true;
    if (!res.headersSent) {
      res.status(500).json({ error: "Cancel failed", code: "CANCEL_ERROR" });
    }
  });
});
