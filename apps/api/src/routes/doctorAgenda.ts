/**
 * Inline calendar ("agenda") actions for the logged-in doctor:
 * create an appointment, edit patient details, reschedule, confirm / mark attended.
 * Cancel stays in bookingCancel.ts.
 */
import { Router, type Response } from "express";
import type { Booking } from "@doctoresrd/shared";
import { formatDrDateTime, normalizeCedula } from "@doctoresrd/shared";
import { bookings } from "../data/fake";
import { fakeBookingStore, fakeCancellationStore } from "../data/slotStore";
import { requireDoctorAuth } from "../middleware/auth";
import { bookingFieldError } from "./bookings";
import { recordEvent } from "../observability/events";
import { removeCalendarEventForBooking, syncBookingToCalendar } from "../services/googleCalendar";

/** Doctor's own agenda routes. */
export const doctorAgendaRouter = Router();

/** Error response. */
function fail(res: Response, status: number, code: string, error: string) {
  res.status(status).json({ error, code });
}

/** Booking of this doctor. */
function ownBooking(doctorId: string, id: string): Booking | undefined {
  const b = bookings.find((x) => x.id === id);
  return b && b.doctorId === doctorId ? b : undefined;
}

/** Returns an error tuple or null when the slot can take a booking for this doctor. */
function slotProblem(doctorId: string, slotId: string, now = new Date()): [number, string, string] | null {
  const slot = fakeBookingStore.findSlot(slotId);
  if (!slot || slot.doctorId !== doctorId) return [404, "SLOT_NOT_FOUND", "Horario no encontrado."];
  if (slot.status === "booked") return [409, "SLOT_ALREADY_BOOKED", "Ese horario ya tiene una cita."];
  if (slot.status !== "open") return [409, "SLOT_NOT_OPEN", "Ese horario no está disponible."];
  if (fakeBookingStore.isSlotBlocked?.(slot)) return [409, "SLOT_BLOCKED", "Ese horario está bloqueado."];
  if (new Date(slot.start) <= now) return [409, "SLOT_IN_PAST", "Solo puedes usar horarios futuros."];
  return null;
}

/** POST /doctors/me/bookings { slotId, patientName, phone, cedula, email? } */
doctorAgendaRouter.post("/me/bookings", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const fieldError = bookingFieldError(body);
  if (fieldError) {
    fail(res, 400, fieldError === "INVALID_EMAIL" ? "INVALID_EMAIL" : "INVALID_PATIENT_FIELDS",
      fieldError === "INVALID_EMAIL" ? "El correo no es válido." : "Revisa el nombre (máx. 120) y el teléfono.");
    return;
  }
  const patientName = String(body.patientName ?? "").trim();
  const phone = String(body.phone ?? "").trim();
  const email = String(body.email ?? "").trim();
  const slotId = String(body.slotId ?? "");
  if (!patientName || !phone || !slotId) {
    fail(res, 400, "MISSING_PATIENT_FIELDS", "Nombre, teléfono y horario son obligatorios.");
    return;
  }
  const cedula = normalizeCedula(body.cedula);
  if (!cedula) {
    fail(res, 400, "INVALID_CEDULA", "La cédula del paciente es obligatoria (formato 000-0000000-0).");
    return;
  }
  const problem = slotProblem(doctorId, slotId);
  if (problem) {
    fail(res, ...problem);
    return;
  }
  const marked = fakeBookingStore.markSlotBooked(slotId)!;
  const booking: Booking = {
    id: fakeBookingStore.nextBookingId(),
    doctorId,
    locationId: marked.locationId,
    slotId: marked.id,
    patientName,
    phone,
    email,
    cedula,
    cedulaIsGuardian: body.cedulaIsGuardian === true,
    status: "confirmed",
    start: marked.start,
    end: marked.end,
    createdAt: new Date().toISOString(),
  };
  fakeBookingStore.createBooking(booking);
  recordEvent({
    type: "booking.created",
    summary: `Cita creada por el médico para el ${formatDrDateTime(booking.start, "es")}`,
    doctorId,
    details: { bookingId: booking.id, slotId, byDoctor: true },
  });
  void syncBookingToCalendar(booking).catch(() => undefined);
  res.status(201).json(booking);
});

/** PATCH /doctors/me/bookings/:id { patientName?, phone?, email? } */
doctorAgendaRouter.patch("/me/bookings/:id", requireDoctorAuth, (req, res) => {
  const b = ownBooking(req.auth!.sub, String(req.params.id));
  if (!b) return fail(res, 404, "BOOKING_NOT_FOUND", "Cita no encontrada.");
  if (b.status === "cancelled") return fail(res, 409, "ALREADY_CANCELLED", "Esta cita fue cancelada.");
  const body = (req.body ?? {}) as Record<string, unknown>;
  const fieldError = bookingFieldError(body);
  if (fieldError) return fail(res, 400, fieldError, fieldError === "INVALID_EMAIL" ? "El correo no es válido." : "Revisa el nombre y el teléfono.");
  const next: Booking = { ...b };
  if (typeof body.patientName === "string") {
    if (!body.patientName.trim()) return fail(res, 400, "MISSING_PATIENT_FIELDS", "El nombre es obligatorio.");
    next.patientName = body.patientName.trim();
  }
  if (typeof body.phone === "string") {
    if (!body.phone.trim()) return fail(res, 400, "MISSING_PATIENT_FIELDS", "El teléfono es obligatorio.");
    next.phone = body.phone.trim();
  }
  if (typeof body.email === "string") next.email = body.email.trim();
  if (body.cedula !== undefined) {
    const ced = normalizeCedula(body.cedula);
    if (!ced) return fail(res, 400, "INVALID_CEDULA", "La cédula debe tener el formato 000-0000000-0.");
    next.cedula = ced;
  }
  fakeCancellationStore.saveBooking(next);
  res.json(next);
});

/** POST /doctors/me/bookings/:id/reschedule { slotId } */
doctorAgendaRouter.post("/me/bookings/:id/reschedule", requireDoctorAuth, async (req, res) => {
  const doctorId = req.auth!.sub;
  const b = ownBooking(doctorId, String(req.params.id));
  if (!b) return fail(res, 404, "BOOKING_NOT_FOUND", "Cita no encontrada.");
  if (b.status === "cancelled" || b.status === "completed" || b.status === "no_show") {
    return fail(res, 409, "BOOKING_NOT_RESCHEDULABLE", "Esta cita ya no se puede mover.");
  }
  const slotId = String(req.body?.slotId ?? "");
  if (!slotId) return fail(res, 400, "SLOT_REQUIRED", "Elige un horario nuevo.");
  if (slotId === b.slotId) return fail(res, 409, "SAME_SLOT", "La cita ya está en ese horario.");
  const problem = slotProblem(doctorId, slotId);
  if (problem) return fail(res, ...problem);
  const marked = fakeBookingStore.markSlotBooked(slotId)!;
  fakeCancellationStore.freeSlot(b);
  const next: Booking = { ...b, calendarRevision: (b.calendarRevision ?? 0) + 1, slotId: marked.id, locationId: marked.locationId, start: marked.start, end: marked.end };
  fakeCancellationStore.saveBooking(next);
  try {
    await removeCalendarEventForBooking(b);
    await syncBookingToCalendar(next);
  } catch {
    /* best effort */
  }
  res.json(next);
});

/** POST /doctors/me/bookings/:id/confirm — pending → confirmed; past confirmed → completed (attended). */
doctorAgendaRouter.post("/me/bookings/:id/confirm", requireDoctorAuth, (req, res) => {
  const b = ownBooking(req.auth!.sub, String(req.params.id));
  if (!b) return fail(res, 404, "BOOKING_NOT_FOUND", "Cita no encontrada.");
  if (b.status === "cancelled") return fail(res, 409, "ALREADY_CANCELLED", "Esta cita fue cancelada.");
  let status: Booking["status"];
  if (b.status === "pending") status = "confirmed";
  else if (b.status === "confirmed" && new Date(b.end) <= new Date()) status = "completed";
  else return fail(res, 409, "NOTHING_TO_CONFIRM", b.status === "completed" ? "Esta cita ya fue atendida." : "Esta cita ya está confirmada.");
  const next: Booking = { ...b, status };
  fakeCancellationStore.saveBooking(next);
  res.json(next);
});

/** Explicit doctor decision only, after the appointment has ended; never automatic. */
doctorAgendaRouter.post("/me/bookings/:id/no-show", requireDoctorAuth, (req, res) => {
  const b = ownBooking(req.auth!.sub, String(req.params.id));
  if (!b) return fail(res, 404, "BOOKING_NOT_FOUND", "Cita no encontrada.");
  if (b.status !== "confirmed" || !(Date.parse(b.end) <= Date.now()))
    return fail(res, 409, "INVALID_BOOKING_STATE", "Solo puedes marcar que no asistió después de finalizar una cita confirmada.");
  const next: Booking = { ...b, status: "no_show" };
  fakeCancellationStore.saveBooking(next);
  res.json(next);
});
