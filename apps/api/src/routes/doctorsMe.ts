/** Split out of doctors.ts (pure refactor, no behavior change). Doctor self-service routes under /me (bookings, reviews, hours, locations, slots). */
import { findPatientByCedula, getPatient } from "../data/accountStore";
import type { Booking } from "@doctoresrd/shared";
import { addDaysToDateKey, dateKeyFromInput, drDayStart, sortBookingsForList } from "@doctoresrd/shared";
import { bookings, getDoctor, getLocationsForDoctor, nextId, recountApprovedRatings, reviews } from "../data/fake";
import { generateSlotsForDoctor, listSlotsForDoctor, refreshScheduleFullness, setWeekAvailability, deleteSlotsForLocation } from "../data/slotStore";
import { DEFAULT_GENERATE_DAYS } from "../services/constants";
import { requireDoctorAuth } from "../middleware/auth";
import { isDemoMode } from "../config/demoMode";
import { doctorHasLoginIpMatch, getClientIp, hashClientIp, ipHashesMatch, toPublicReview } from "../services/reviewSecurity";
import { deleteBlocksForLocation } from "../data/blockStore";
import { parseLocationInput } from "../services/locationInput";
import { MAX_ENABLED_STARTS, MAX_GENERATE_DAYS, MAX_LOCATIONS_PER_DOCTOR, deriveWeeklyHoursFromStarts, parseHoursInput, withLocationLabel } from "./doctorsInput";
import { Router } from "express";

/** Doctor's own profile, hours, locations and reviews. */
export const doctorMeRouter = Router();

/** Older bookings made while logged in carry no cédula: take it from the patient account (or its tutor's). */
function withAccountCedula(b: Booking): Booking {
  const p = b.patientId ? getPatient(b.patientId) : undefined;
  if (!p) return b;
  if (p.cedula) return { ...b, cedula: p.cedula, cedulaIsGuardian: false };
  const g = p.guardianPatientId ? getPatient(p.guardianPatientId) : undefined;
  return g?.cedula ? { ...b, cedula: g.cedula, cedulaIsGuardian: true } : b;
}

// Protected /me/* routes (Bearer JWT required)
doctorMeRouter.get("/me/bookings", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  // Upcoming first (soonest first), then past / cancelled (most recent first).
  // cedulaHasRecord only says a record exists; opening it goes through /patients/lookup (access rules + access log).
  res.json(
    sortBookingsForList(bookings.filter((b) => b.doctorId === doctorId)).map((b0) => {
      const b = b0.cedula ? b0 : withAccountCedula(b0);
      return b.cedula ? { ...b, cedulaHasRecord: Boolean(findPatientByCedula(b.cedula)) } : b;
    })
  );
});

/** Pending patient reviews awaiting doctor Accept / Decline. */
doctorMeRouter.get("/me/reviews/pending", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const pending = reviews
    .filter((r) => r.doctorId === doctorId && r.status === "pending")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((r) => toPublicReview(r as unknown as Record<string, unknown>));
  res.json(pending);
});

/** Publishes a pending review. */
doctorMeRouter.post("/me/reviews/:id/accept", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const review = reviews.find((r) => r.id === req.params.id);
  if (!review || review.doctorId !== doctorId) {
    res.status(404).json({
      error: "Reseña no encontrada",
      code: "REVIEW_NOT_FOUND",
    });
    return;
  }
  if (review.status !== "pending") {
    res.status(409).json({
      error: `La reseña no está pendiente (estado: ${review.status})`,
      code: "REVIEW_NOT_PENDING",
    });
    return;
  }

  const acceptIpHash = hashClientIp(getClientIp(req));
  const sameAsSubmitter = ipHashesMatch(review.submitterIpHash, acceptIpHash);
  const sameAsRecentLogin = doctorHasLoginIpMatch(
    doctorId,
    review.submitterIpHash
  );
  // Demo environment: videos are recorded from a single machine, so the self-review guard would reject every demo review.
  if (!isDemoMode() && (sameAsSubmitter || sameAsRecentLogin)) {
    // Auto-reject suspected self-review / gaming
    review.status = "rejected";
    recountApprovedRatings(doctorId);
    res.status(403).json({
      error:
        "No se puede aceptar esta reseña: la IP del envío coincide con tu sesión o inicios de sesión recientes. Posible auto-reseña.",
      code: "SELF_REVIEW_BLOCKED",
      review: toPublicReview(review as unknown as Record<string, unknown>),
    });
    return;
  }

  review.status = "approved";
  recountApprovedRatings(doctorId);
  res.json(toPublicReview(review as unknown as Record<string, unknown>));
});

/** Declines a pending review. */
doctorMeRouter.post("/me/reviews/:id/decline", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const review = reviews.find((r) => r.id === req.params.id);
  if (!review || review.doctorId !== doctorId) {
    res.status(404).json({
      error: "Reseña no encontrada",
      code: "REVIEW_NOT_FOUND",
    });
    return;
  }
  if (review.status !== "pending") {
    res.status(409).json({
      error: `La reseña no está pendiente (estado: ${review.status})`,
      code: "REVIEW_NOT_PENDING",
    });
    return;
  }
  review.status = "rejected";
  recountApprovedRatings(doctorId);
  res.json(toPublicReview(review as unknown as Record<string, unknown>));
});

/** The doctor's own data. */
doctorMeRouter.get("/me", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const doc = getDoctor(doctorId);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }
  res.json(withLocationLabel(doc));
});
/** Sets weekly hours. */
doctorMeRouter.put("/me/hours", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const doc = getDoctor(doctorId);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }
  const hours = req.body?.hours ?? req.body ?? [];
  if (Array.isArray(hours)) {
    const parsedHours = parseHoursInput(hours);
    if (!parsedHours) {
      res.status(400).json({ error: "Horario inválido.", code: "INVALID_HOURS" });
      return;
    }
    doc.hours = parsedHours;
  }
  res.json({ ok: true, hours: doc.hours, doctorId });
});

/** Locations. */
doctorMeRouter.get("/me/locations", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  res.json(getLocationsForDoctor(doctorId));
});

/** Adds a location. */
doctorMeRouter.post("/me/locations", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const doc = getDoctor(doctorId);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }
  // Only name + address are required; city, phone and map coordinates are
  // optional (without coordinates it just doesn't show in distance search).
  if (doc.locations.length >= MAX_LOCATIONS_PER_DOCTOR) {
    res.status(400).json({ error: `Máximo ${MAX_LOCATIONS_PER_DOCTOR} consultorios.`, code: "TOO_MANY_LOCATIONS" });
    return;
  }
  const parsed = parseLocationInput(req.body, { partial: false });
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error, code: parsed.code });
    return;
  }
  const v = parsed.value;
  const loc = {
    id: nextId("loc"),
    doctorId,
    name: v.name!,
    address: v.address!,
    city: v.city,
    lat: v.lat,
    lng: v.lng,
    phone: v.phone,
  };
  doc.locations = [...doc.locations, loc];
  res.status(201).json(loc);
});

/** Edits a location. */
doctorMeRouter.put("/me/locations/:id", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const doc = getDoctor(doctorId);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }
  const idx = doc.locations.findIndex((l) => l.id === req.params.id);
  if (idx < 0) {
    res.status(404).json({ error: "Consultorio no encontrado", code: "LOCATION_NOT_FOUND" });
    return;
  }
  const parsed = parseLocationInput(req.body, { partial: true });
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error, code: parsed.code });
    return;
  }
  const v = parsed.value;
  const next = { ...doc.locations[idx]! };
  if (v.name !== undefined) next.name = v.name;
  if (v.address !== undefined) next.address = v.address;
  if (v.hasCity) next.city = v.city;
  if (v.hasPhone) next.phone = v.phone;
  if (v.hasCoords) {
    next.lat = v.lat;
    next.lng = v.lng;
  }
  doc.locations[idx] = next;
  res.json(next);
});

/** Removes a location. */
doctorMeRouter.delete("/me/locations/:id", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const doc = getDoctor(doctorId);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }
  const locId = req.params.id;
  const before = doc.locations.length;
  doc.locations = doc.locations.filter((l) => l.id !== locId);
  if (doc.locations.length === before) {
    res.status(404).json({ error: "Consultorio no encontrado", code: "LOCATION_NOT_FOUND" });
    return;
  }
  doc.hours = doc.hours.filter((h) => h.locationId !== locId);
  deleteSlotsForLocation(doctorId, locId);
  deleteBlocksForLocation(doctorId, locId);
  res.json({ ok: true, id: locId });
});

/** Own slots. */
doctorMeRouter.get("/me/slots", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const locationId = req.query.locationId ? String(req.query.locationId) : undefined;
  const from = req.query.from ? new Date(String(req.query.from)) : undefined;
  const to = req.query.to ? new Date(String(req.query.to)) : undefined;
  const slots = listSlotsForDoctor(doctorId, { locationId, from, to }).map((s) => ({
    id: s.id,
    doctorId: s.doctorId,
    locationId: s.locationId,
    start: s.start,
    end: s.end,
    available: s.status === "open",
    status: s.status,
  }));
  res.json(slots);
});

/**
 * PUT /doctors/me/availability
 * Body: { locationId, weekStart: "YYYY-MM-DD" (Dominican Monday), enabledStarts: ISO[] }
 * Syncs open slots for that location + week: Mon 00:00 – next Mon 00:00
 * Dominican time. enabledStarts are real UTC instants (9:00 a. m. DR = 13:00Z).
 */
doctorMeRouter.put("/me/availability", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const doc = getDoctor(doctorId);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }
  const locationId = String(req.body?.locationId ?? "");
  const weekStartRaw = String(req.body?.weekStart ?? "");
  const enabledStarts = Array.isArray(req.body?.enabledStarts)
    ? req.body.enabledStarts.map((x: unknown) => String(x).slice(0, 40))
    : [];
  if (enabledStarts.length > MAX_ENABLED_STARTS) {
    res.status(400).json({ error: "Demasiados horarios para una semana.", code: "TOO_MANY_SLOTS" });
    return;
  }
  if (!locationId || !weekStartRaw) {
    res.status(400).json({
      error: "locationId y weekStart son requeridos",
      code: "AVAILABILITY_FIELDS_REQUIRED",
    });
    return;
  }
  if (!doc.locations.some((l) => l.id === locationId)) {
    res.status(404).json({ error: "Consultorio no encontrado", code: "LOCATION_NOT_FOUND" });
    return;
  }
  const weekStartKey = dateKeyFromInput(weekStartRaw);
  if (!weekStartKey) {
    res.status(400).json({ error: "weekStart inválido", code: "INVALID_WEEK_START" });
    return;
  }
  const weekStart = drDayStart(weekStartKey);
  const weekEnd = drDayStart(addDaysToDateKey(weekStartKey, 7));

  const result = setWeekAvailability({
    doctorId,
    locationId,
    weekStart,
    weekEnd,
    enabledStarts,
  });

  // Keep weekly-hours display in sync with marked open slots for this week.
  doc.hours = [
    ...doc.hours.filter((h) => h.locationId !== locationId),
    ...deriveWeeklyHoursFromStarts(locationId, enabledStarts),
  ];

  refreshScheduleFullness();
  res.json({
    ok: true,
    doctorId,
    locationId,
    weekStart: weekStart.toISOString(),
    weekEnd: weekEnd.toISOString(),
    created: result.created,
    deleted: result.deleted,
    keptBooked: result.keptBooked,
    skippedBlocked: result.skippedBlocked,
    openCount: result.slots.filter((s) => s.status === "open").length,
    hours: doc.hours.filter((h) => h.locationId === locationId),
    slots: result.slots.map((s) => ({
      id: s.id,
      doctorId: s.doctorId,
      locationId: s.locationId,
      start: s.start,
      end: s.end,
      available: s.status === "open",
      status: s.status,
    })),
  });
});

/**
 * POST /doctors/me/slots/generate
 * Auth required — generates open slots for the logged-in doctor.
 * Body optional: { days?: number, locationId?: string, from?: string, to?: string }
 */
doctorMeRouter.post("/me/slots/generate", requireDoctorAuth, async (req, res) => {
  const doctorId = req.auth!.sub;
  const doc = getDoctor(doctorId);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found" });
    return;
  }

  const days =
    req.body?.days !== undefined
      ? Number(req.body.days)
      : DEFAULT_GENERATE_DAYS;
  const locationId = req.body?.locationId
    ? String(req.body.locationId)
    : undefined;
  let from = req.body?.from ? new Date(String(req.body.from)) : undefined;
  let to = req.body?.to ? new Date(String(req.body.to)) : undefined;
  if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime()))) {
    from = undefined;
    to = undefined;
  }
  // Never generate an unbounded number of slots (memory/DB growth).
  const maxSpanMs = MAX_GENERATE_DAYS * 24 * 60 * 60 * 1000;
  if (from && to && (to.getTime() - from.getTime() > maxSpanMs || to < from)) {
    res.status(400).json({ error: `El rango máximo es de ${MAX_GENERATE_DAYS} días.`, code: "RANGE_TOO_LARGE" });
    return;
  }

  const result = await generateSlotsForDoctor({
    doctorId,
    locationId,
    from,
    to,
    days: Number.isFinite(days) ? Math.min(Math.max(Math.trunc(days), 1), MAX_GENERATE_DAYS) : DEFAULT_GENERATE_DAYS,
  });

  refreshScheduleFullness();

  res.status(200).json({
    ok: true,
    doctorId,
    created: result.created,
    skippedOverlapping: result.skippedOverlapping,
    totalInRange: result.slots.length,
    openCount: result.slots.filter((s) => s.status === "open").length,
  });
});
