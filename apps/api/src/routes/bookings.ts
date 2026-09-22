import { Router } from "express";
import { getDoctor, isPubliclyListed } from "../data/fake";
import { fakeBookingStore } from "../data/slotStore";
import { createBooking } from "../services/bookingService";
import { syncBookingToCalendar } from "../services/googleCalendar";

export const bookingsRouter = Router();

bookingsRouter.post("/", (req, res) => {
  const { doctorId, slotId, patientName, phone, email } = req.body ?? {};

  if (doctorId) {
    const doc = getDoctor(String(doctorId));
    if (!doc || !isPubliclyListed(doc)) {
      res.status(404).json({
        error: "Doctor not found",
        code: "DOCTOR_NOT_FOUND",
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

  // Best-effort Google Calendar event; booking succeeds even if this fails.
  void syncBookingToCalendar(result.booking).catch(() => undefined);

  res.status(201).json(result.booking);
});
