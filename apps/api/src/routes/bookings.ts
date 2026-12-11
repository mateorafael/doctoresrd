/**
 * Creates bookings (logged-in patient or guest with cédula).
 */
import { normalizeCedula } from "@doctoresrd/shared";
import { Router } from "express";
import { getDoctor, isPubliclyListed } from "../data/fake";
import { fakeBookingStore } from "../data/slotStore";
import { createBooking } from "../services/bookingService";
import { syncBookingToCalendar } from "../services/googleCalendar";
import { recordEvent } from "../observability/events";
import { notifyBookingCreated } from "../services/bookingCreatedNotify";
import { formatDrDateTime } from "@doctoresrd/shared";

import { rateLimitByIp } from "../services/rateLimit";
import { tryGetAuth } from "../middleware/auth";
import { getPatient } from "../data/accountStore";

/** Booking routes. */
export const bookingsRouter = Router();

/** Per IP: at most 10 bookings per hour (stops one client from holding every slot). */
const bookingLimiter = rateLimitByIp({
  limit: 10,
  windowMs: 60 * 60 * 1000,
  message: "Hiciste demasiadas reservas seguidas. Intenta más tarde o llama al consultorio.",
  name: "bookings.bookingLimiter",
});

const BOOKING_EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;

/** Patient fields: types and sizes (null = OK). */
export function bookingFieldError(body: Record<string, unknown>): string | null {
  const { patientName, phone, email, doctorId, slotId } = body;
  for (const v of [patientName, phone, email, doctorId, slotId]) {
    if (v !== undefined && v !== null && typeof v !== "string" && typeof v !== "number") return "INVALID";
  }
  if (typeof patientName === "string" && patientName.trim().length > 120) return "INVALID";
  if (typeof phone === "string" && (phone.trim().length > 40 || !/^[0-9+()\-.\s]*$/.test(phone.trim()))) return "INVALID";
  if (typeof email === "string" && email.trim() && (email.trim().length > 254 || !BOOKING_EMAIL_RE.test(email.trim()))) {
    return "INVALID_EMAIL";
  }
  if (String(doctorId ?? "").length > 100 || String(slotId ?? "").length > 200) return "INVALID";
  return null;
}

/** Books an open slot. */
bookingsRouter.post("/", bookingLimiter, (req, res) => {
  const { doctorId, slotId, patientName, phone, email } = req.body ?? {};
  // Public booking form: cédula is required (###-#######-#, 11 digits).
  const fieldError = bookingFieldError(req.body ?? {});
  if (fieldError) {
    res.status(400).json({
      error:
        fieldError === "INVALID_EMAIL"
          ? "El correo no es válido."
          : "Revisa tu nombre (máx. 120), teléfono (solo números, máx. 40) y correo.",
      code: fieldError === "INVALID_EMAIL" ? "INVALID_EMAIL" : "INVALID_PATIENT_FIELDS",
    });
    return;
  }

  if (doctorId) {
    const doc = getDoctor(String(doctorId));
    if (!doc) {
      res.status(404).json({
        error: "Doctor not found",
        code: "DOCTOR_NOT_FOUND",
      });
      return;
    }
    // Item 20: doctors without an active plan are inactive and can't be booked.
    if (!isPubliclyListed(doc)) {
      res.status(404).json({
        error: "Perfil no disponible: este médico no acepta citas en este momento. / Profile not available: this doctor isn't taking bookings right now.",
        code: "PROFILE_INACTIVE",
      });
      return;
    }
  }

  // "Mis citas": a logged-in patient's booking is linked to their account. Only a
  // valid patient token links; bookings are never matched by email.
  const auth = tryGetAuth(req);
  const patientId = auth?.role === "patient" && getPatient(auth.sub) ? auth.sub : undefined;

  const cedula = normalizeCedula(req.body?.cedula);
  // Missing name/phone/slot keeps its own MISSING_* error from createBooking.
  if (!cedula && slotId && patientName && phone) {
    res.status(400).json({
      error: "Cédula inválida: debe tener 11 dígitos (000-0000000-0). / Invalid cédula: it must have 11 digits (000-0000000-0).",
      code: "INVALID_CEDULA",
    });
    return;
  }
  const cedulaIsGuardian = req.body?.cedulaIsGuardian === true;
  const result = createBooking(fakeBookingStore, {
    doctorId: doctorId !== undefined ? String(doctorId) : "",
    slotId: slotId !== undefined ? String(slotId) : "",
    patientName,
    phone,
    email,
    patientId,
    ...(cedula ? { cedula } : {}),
    cedulaIsGuardian,
  });

  if (!result.ok) {
    res.status(result.status).json({
      error: result.error,
      code: result.code,
    });
    return;
  }

  const doc = getDoctor(result.booking.doctorId);
  recordEvent({
    type: "booking.created",
    summary: `Nueva cita con ${doc?.name ?? result.booking.doctorId} para el ${formatDrDateTime(result.booking.start, "es")}`,
    doctorId: result.booking.doctorId,
    details: {
      bookingId: result.booking.id,
      slotId: result.booking.slotId,
      locationId: result.booking.locationId,
      start: result.booking.start,
      linkedToPatient: Boolean(patientId),
    },
  });

  // Best-effort Google Calendar event; booking succeeds even if this fails.
  void syncBookingToCalendar(result.booking).catch(() => undefined);
  // Confirmation email to the patient (if they gave one) + notice to the doctor. Never blocks the booking.
  void notifyBookingCreated(result.booking);

  res.status(201).json(result.booking);
});
