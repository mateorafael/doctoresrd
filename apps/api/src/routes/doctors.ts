import { normalizeOptionalUrl } from "@doctoresrd/shared";
import { Router } from "express";
import {
  bookings,
  doctors,
  distanceMiles,
  getDoctor,
  getLocationsForDoctor,
  reviews,
  toSummary,
} from "../data/fake";
import {
  ensureSlotsForQuery,
  generateSlotsForDoctor,
  refreshScheduleFullness,
} from "../data/slotStore";
import { DEFAULT_GENERATE_DAYS } from "../services/constants";
import { sortDoctorsByBoostFairness } from "../services/boostFairness";
import { requireDoctorAuth } from "../middleware/auth";

export const doctorsRouter = Router();

doctorsRouter.get("/", (req, res) => {
  const city = req.query.city ? String(req.query.city).toLowerCase() : undefined;
  const specialty = req.query.specialty
    ? String(req.query.specialty).toLowerCase()
    : undefined;
  const subspecialty = req.query.subspecialty
    ? String(req.query.subspecialty).toLowerCase()
    : undefined;
  const gender = req.query.gender
    ? String(req.query.gender).toLowerCase()
    : undefined;
  const minRating = req.query.minRating
    ? Number(req.query.minRating)
    : undefined;
  const lat = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
  const lng = req.query.lng !== undefined ? Number(req.query.lng) : undefined;
  const radiusMiles =
    req.query.radiusMiles !== undefined
      ? Number(req.query.radiusMiles)
      : undefined;

  refreshScheduleFullness();

  let list = doctors.filter((d) => d.active);

  if (city) {
    list = list.filter((d) => d.city.toLowerCase().includes(city));
  }
  if (specialty) {
    list = list.filter(
      (d) =>
        d.specialtyId.toLowerCase() === specialty ||
        d.specialtyName.toLowerCase().includes(specialty) ||
        d.specialtyNameEs?.toLowerCase().includes(specialty)
    );
  }
  if (subspecialty) {
    list = list.filter(
      (d) =>
        d.subspecialtyId?.toLowerCase() === subspecialty ||
        d.subspecialtyName?.toLowerCase().includes(subspecialty) ||
        d.subspecialtyNameEs?.toLowerCase().includes(subspecialty)
    );
  }
  if (gender) {
    list = list.filter((d) => d.gender === gender);
  }
  if (minRating !== undefined && !Number.isNaN(minRating)) {
    list = list.filter((d) => d.ratingsAvg >= minRating);
  }
  if (
    lat !== undefined &&
    lng !== undefined &&
    radiusMiles !== undefined &&
    !Number.isNaN(lat) &&
    !Number.isNaN(lng) &&
    !Number.isNaN(radiusMiles)
  ) {
    list = list.filter((d) =>
      d.locations.some(
        (loc) => distanceMiles(lat, lng, loc.lat, loc.lng) <= radiusMiles
      )
    );
  }

  const hasOrigin =
    lat !== undefined &&
    lng !== undefined &&
    !Number.isNaN(lat) &&
    !Number.isNaN(lng);

  const rankable = list.map((d) => {
    let dist: number | undefined;
    if (hasOrigin) {
      dist = Math.min(
        ...d.locations.map((loc) => distanceMiles(lat!, lng!, loc.lat, loc.lng))
      );
    }
    return { ...d, distanceMiles: dist };
  });

  const sorted = sortDoctorsByBoostFairness(rankable, {
    useDistance: hasOrigin,
  });

  res.json(sorted.map(toSummary));
});

// Protected /me/* routes (Bearer JWT required)
doctorsRouter.get("/me/bookings", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  res.json(bookings.filter((b) => b.doctorId === doctorId));
});

doctorsRouter.post("/me/profile", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const doc = getDoctor(doctorId);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }
  const updates = req.body ?? {};
  if (typeof updates.name === "string") doc.name = updates.name;
  if (typeof updates.city === "string") doc.city = updates.city;
  if (typeof updates.bio === "string") doc.bio = updates.bio;
  if (typeof updates.gender === "string") {
    if (updates.gender === "female" || updates.gender === "male" || updates.gender === "other") {
      doc.gender = updates.gender;
    }
  }
  const urlFields = ["websiteUrl", "publicationsUrl", "instagramUrl"] as const;
  try {
    for (const key of urlFields) {
      if (key in updates) {
        const normalized = normalizeOptionalUrl(updates[key]);
        doc[key] = normalized;
      }
    }
  } catch {
    res.status(400).json({ error: "Invalid URL", code: "INVALID_URL" });
    return;
  }
  res.json(toSummary(doc));
});

doctorsRouter.post("/me/photo", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const doc = getDoctor(doctorId);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }
  const photoUrl =
    typeof req.body?.photoUrl === "string"
      ? req.body.photoUrl
      : "https://example.com/fake.jpg";
  doc.photoUrl = photoUrl;
  res.json({ photoUrl });
});

doctorsRouter.put("/me/hours", requireDoctorAuth, (req, res) => {
  const hours = req.body?.hours ?? req.body ?? [];
  res.json({ ok: true, hours, doctorId: req.auth!.sub });
});

/**
 * POST /doctors/me/slots/generate
 * Auth required — generates open slots for the logged-in doctor.
 * Body optional: { days?: number, locationId?: string, from?: string, to?: string }
 */
doctorsRouter.post("/me/slots/generate", requireDoctorAuth, async (req, res) => {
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
  const from = req.body?.from ? new Date(String(req.body.from)) : undefined;
  const to = req.body?.to ? new Date(String(req.body.to)) : undefined;

  const result = await generateSlotsForDoctor({
    doctorId,
    locationId,
    from,
    to,
    days: Number.isFinite(days) ? days : DEFAULT_GENERATE_DAYS,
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

doctorsRouter.get("/:id", (req, res) => {
  const doc = getDoctor(req.params.id);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found" });
    return;
  }
  res.json(doc);
});

doctorsRouter.get("/:id/locations", (req, res) => {
  const doc = getDoctor(req.params.id);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found" });
    return;
  }
  res.json(getLocationsForDoctor(req.params.id));
});

doctorsRouter.get("/:id/slots", async (req, res) => {
  const doc = getDoctor(req.params.id);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found" });
    return;
  }
  const locationId = req.query.locationId
    ? String(req.query.locationId)
    : undefined;
  const from = req.query.from ? String(req.query.from) : undefined;
  const to = req.query.to ? String(req.query.to) : undefined;

  const slots = await ensureSlotsForQuery(
    req.params.id,
    locationId,
    from,
    to
  );
  res.json(slots);
});

doctorsRouter.get("/:id/reviews", (req, res) => {
  const doc = getDoctor(req.params.id);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found" });
    return;
  }
  res.json(reviews.filter((r) => r.doctorId === req.params.id));
});
