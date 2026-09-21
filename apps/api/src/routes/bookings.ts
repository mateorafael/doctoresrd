import { Router } from "express";
import type { Booking } from "@doctoresrd/shared";
import { bookings, generateSlots, getDoctor, nextId } from "../data/fake";

export const bookingsRouter = Router();

bookingsRouter.post("/", (req, res) => {
  const { doctorId, slotId, patientName, phone, email } = req.body ?? {};
  if (!doctorId || !slotId || !patientName || !phone || !email) {
    res.status(400).json({
      error: "doctorId, slotId, patientName, phone, and email are required",
    });
    return;
  }

  const doc = getDoctor(String(doctorId));
  if (!doc) {
    res.status(404).json({ error: "Doctor not found" });
    return;
  }

  const slots = generateSlots(String(doctorId), undefined, undefined, undefined);
  const slot = slots.find((s) => s.id === String(slotId));

  const now = new Date().toISOString();
  const booking: Booking = {
    id: nextId("book"),
    doctorId: String(doctorId),
    locationId: slot?.locationId ?? doc.locations[0]?.id ?? "loc-unknown",
    slotId: String(slotId),
    patientName: String(patientName),
    phone: String(phone),
    email: String(email),
    status: "confirmed",
    start: slot?.start ?? now,
    end: slot?.end ?? now,
    createdAt: now,
  };

  bookings.push(booking);
  res.status(201).json(booking);
});
