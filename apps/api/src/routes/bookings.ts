import { Router } from "express";
import { getDoctor, isPubliclyListed } from "../data/fake";
import { fakeBookingStore } from "../data/slotStore";
import { createBooking } from "../services/bookingService";
import { syncBookingToCalendar } from "../services/googleCalendar";
import { recordEvent } from "../observability/events";
import { formatDrDateTime } from "@doctoresrd/shared";

export const bookingsRouter = Router();

bookingsRouter.post("/", (req, res) => {
  const { doctorId, slotId, patientName, phone, email } = req.body ?? {};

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

  const result = createBooking(fakeBookingStore, {
    doctorId: doctorId !== undefined ? String(doctorId) : "",
    slotId: slotId !== undefined ? String(slotId) : "",
    patientName,
    phone,
    email,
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
    },
  });

  // Best-effort Google Calendar event; booking succeeds even if this fails.
  void syncBookingToCalendar(result.booking).catch(() => undefined);

  res.status(201).json(result.booking);
});
