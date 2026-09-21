import { Router } from "express";
import {
  bookings,
  doctors,
  distanceMiles,
  generateSlots,
  getDoctor,
  getLocationsForDoctor,
  reviews,
  toSummary,
} from "../data/fake";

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

  let list = doctors.filter((d) => d.active);

  if (city) {
    list = list.filter((d) => d.city.toLowerCase().includes(city));
  }
  if (specialty) {
    list = list.filter(
      (d) =>
        d.specialtyId.toLowerCase() === specialty ||
        d.specialtyName.toLowerCase().includes(specialty)
    );
  }
  if (subspecialty) {
    list = list.filter(
      (d) =>
        d.subspecialtyId?.toLowerCase() === subspecialty ||
        d.subspecialtyName?.toLowerCase().includes(subspecialty)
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

  // Boosted first, then by scheduleFullness ascending (fairness: less full rises).
  list = [...list].sort((a, b) => {
    if (a.isBoosted !== b.isBoosted) return a.isBoosted ? -1 : 1;
    return a.scheduleFullness - b.scheduleFullness;
  });

  res.json(list.map(toSummary));
});

// Static /me/* routes before /:id
doctorsRouter.get("/me/bookings", (_req, res) => {
  // Bearer ignored; return fake bookings for doc-1 as the "logged-in" doctor.
  res.json(bookings.filter((b) => b.doctorId === "doc-1"));
});

doctorsRouter.post("/me/profile", (req, res) => {
  // Auth header Bearer ignored but accepted.
  const updates = req.body ?? {};
  const base = toSummary(doctors[0]);
  res.json({ ...base, ...updates, id: base.id });
});

doctorsRouter.post("/me/photo", (_req, res) => {
  res.json({ photoUrl: "https://example.com/fake.jpg" });
});

doctorsRouter.put("/me/hours", (req, res) => {
  const hours = req.body?.hours ?? req.body ?? [];
  res.json({ ok: true, hours });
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

doctorsRouter.get("/:id/slots", (req, res) => {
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
  res.json(generateSlots(req.params.id, locationId, from, to));
});

doctorsRouter.get("/:id/reviews", (req, res) => {
  const doc = getDoctor(req.params.id);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found" });
    return;
  }
  res.json(reviews.filter((r) => r.doctorId === req.params.id));
});
