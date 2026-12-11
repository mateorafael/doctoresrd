/**
 * "Mis citas" (patient): bookings made while logged in, upcoming and past, and
 * cancellation with the same rules as the doctor's (only future, not already
 * cancelled). The doctor is emailed and the slot goes back to open.
 *
 *   GET  /patients/me/bookings
 *   POST /patients/me/bookings/:id/cancel
 */
import { Router } from "express";
import { formatDrDateTime, type Booking } from "@doctoresrd/shared";
import { requirePatientAuth } from "../middleware/auth";
import { bookings, getDoctor } from "../data/fake";
import { doctorCredentials } from "../data/authStore";
import { fakeCancellationStore } from "../data/slotStore";
import { cancelBooking } from "../services/bookingCancellation";
import { removeCalendarEventForBooking } from "../services/googleCalendar";
import { buildPatientCancelledEmail } from "../services/patientCancelEmail";
import { sendMail } from "../services/mail";
import { getPrimaryFrontendUrl } from "../config/origins";
import { recordEvent } from "../observability/events";

/** Patient's own bookings. */
export const patientBookingsRouter = Router();

type PatientBookingView = {
  id: string;
  doctorId: string;
  doctorName: string;
  specialty: string | null;
  locationName: string | null;
  address: string | null;
  locationPhone: string | null;
  start: string;
  end: string;
  status: Booking["status"];
  cancelledAt: string | null;
  cancelledBy: "doctor" | "patient" | null;
  cancellationReason: string | null;
  /** Future and not cancelled: the patient may cancel it. */
  canCancel: boolean;
  /** Cédula given at booking (digits), and whether it is the tutor's. */
  cedula: string | null;
  cedulaIsGuardian: boolean;
};

/** Booking as shown to the patient (can it still be cancelled?). */
function toView(b: Booking, now: number): PatientBookingView {
  const doc = getDoctor(b.doctorId);
  const loc = doc?.locations.find((l) => l.id === b.locationId);
  return {
    id: b.id,
    doctorId: b.doctorId,
    doctorName: doc?.name ?? "—",
    specialty: doc ? doc.specialtyNameEs ?? doc.specialtyName ?? null : null,
    locationName: loc?.name || null,
    address: loc ? [loc.address, loc.city].filter(Boolean).join(", ") || null : null,
    locationPhone: loc?.phone || null,
    start: b.start,
    end: b.end,
    status: b.status,
    cancelledAt: b.cancelledAt ?? null,
    cancelledBy: b.status === "cancelled" ? (b.cancelledBy ?? "doctor") : null,
    cancellationReason: b.cancellationReason ?? null,
    cedula: b.cedula ?? null,
    cedulaIsGuardian: Boolean(b.cedulaIsGuardian),
    canCancel: b.status !== "cancelled" && b.status !== "completed" && b.status !== "no_show" && Date.parse(b.start) > now,
  };
}

/** Upcoming (soonest first) and past (most recent first). Cancelled future ones are listed under upcoming. */
function patientBookings(patientId: string, now = Date.now()): { upcoming: PatientBookingView[]; past: PatientBookingView[] } {
  const mine = bookings.filter((b) => b.patientId === patientId).map((b) => toView(b, now));
  const upcoming = mine.filter((b) => Date.parse(b.start) > now).sort((a, b) => a.start.localeCompare(b.start));
  const past = mine.filter((b) => Date.parse(b.start) <= now).sort((a, b) => b.start.localeCompare(a.start));
  return { upcoming, past };
}

/** Lists bookings. */
patientBookingsRouter.get("/me/bookings", requirePatientAuth, (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json(patientBookings(req.auth!.sub));
});

/** Cancels a booking. */
patientBookingsRouter.post("/me/bookings/:id/cancel", requirePatientAuth, (req, res, next) => {
  (async () => {
    const patientId = req.auth!.sub;
    const result = cancelBooking(fakeCancellationStore, {
      bookingId: String(req.params.id).slice(0, 200),
      patientId,
      reason: req.body?.reason,
    });
    if (!result.ok) {
      // Someone else's booking looks the same as a missing one.
      const status = result.code === "FORBIDDEN" ? 404 : result.status;
      const code = result.code === "FORBIDDEN" ? "BOOKING_NOT_FOUND" : result.code;
      res.status(status).json({ error: result.code === "FORBIDDEN" ? "Cita no encontrada." : result.error, code });
      return;
    }
    const booking = result.booking;
    const doc = getDoctor(booking.doctorId);
    recordEvent({
      type: "booking.cancelled",
      summary: `El paciente canceló su cita con ${doc?.name ?? booking.doctorId} del ${formatDrDateTime(booking.start, "es")}`,
      doctorId: booking.doctorId,
      details: { bookingId: booking.id, slotId: booking.slotId, start: booking.start, by: "patient" },
    });
    const to = doctorCredentials.find((c) => c.doctorId === booking.doctorId)?.email ?? doc?.email ?? "";
    const loc = doc?.locations.find((l) => l.id === booking.locationId);
    const frontend = getPrimaryFrontendUrl().replace(/\/$/, "");
    const [mail] = await Promise.all([
      to
        ? sendMail({
            doctorId: booking.doctorId,
            ...buildPatientCancelledEmail({
              to,
              doctorName: doc?.name ?? "Doctor",
              patientName: booking.patientName,
              start: booking.start,
              location: loc ? [loc.name, loc.address, loc.city].filter(Boolean).join(", ") : undefined,
              dashboardUrl: `${frontend}/doctor`,
            }),
          }).catch(() => ({ sent: false as const, reason: "send_failed" as const }))
        : Promise.resolve(null),
      removeCalendarEventForBooking(booking).catch(() => null),
    ]);
    res.json({ booking: toView(booking, Date.now()), doctorNotified: Boolean(mail?.sent) });
  })().catch(next);
});
