import {
  normalizeOptionalUrl,
  countReviewTags,
  featuredReviewTags,
  doctorSpeaksLanguage,
  normalizeLanguageCode,
  DEFAULT_SEARCH_RADIUS_MILES,
  isUnlimitedSearchRadius,
} from "@doctoresrd/shared";
import { Router } from "express";
import {
  approvedReviews,
  bookings,
  doctors,
  distanceMiles,
  getDoctor,
  getLocationsForDoctor,
  isPubliclyListed,
  recountApprovedRatings,
  reviews,
  toSummary,
  specialties,
} from "../data/fake";
import {
  ensureSlotsForQuery,
  generateSlotsForDoctor,
  refreshScheduleFullness,
} from "../data/slotStore";
import { DEFAULT_GENERATE_DAYS } from "../services/constants";
import { isBoostActive, sortDoctorsByBoostFairness } from "../services/boostFairness";
import { requireDoctorAuth } from "../middleware/auth";
import {
  doctorHasLoginIpMatch,
  getClientIp,
  hashClientIp,
  ipHashesMatch,
  toPublicReview,
} from "../services/reviewSecurity";
import { calendarRouter } from "./calendar";

export const doctorsRouter = Router();

// Google Calendar connect/disconnect (Bearer doctor JWT)
doctorsRouter.use(calendarRouter);

doctorsRouter.get("/", (req, res) => {
  const nameQ = (req.query.q ?? req.query.name)
    ? String(req.query.q ?? req.query.name).toLowerCase().trim()
    : undefined;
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
  const languageRaw = req.query.language ?? req.query.languages;
  const language = languageRaw
    ? String(Array.isArray(languageRaw) ? languageRaw[0] : languageRaw).trim()
    : undefined;
  const lat = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
  const lng = req.query.lng !== undefined ? Number(req.query.lng) : undefined;
  const hasOriginCoords =
    lat !== undefined &&
    lng !== undefined &&
    !Number.isNaN(lat) &&
    !Number.isNaN(lng);
  // When the client sends a search origin, default to 5 miles (not unlimited).
  const radiusMiles =
    req.query.radiusMiles !== undefined
      ? Number(req.query.radiusMiles)
      : hasOriginCoords
        ? DEFAULT_SEARCH_RADIUS_MILES
        : undefined;

  refreshScheduleFullness();

  let list = doctors.filter((d) => isPubliclyListed(d));

  if (nameQ) {
    list = list.filter((d) => d.name.toLowerCase().includes(nameQ));
  }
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
  if (language) {
    list = list.filter((d) => doctorSpeaksLanguage(d.languages, language));
  }
  // radiusMiles <= 0 ("Sin límite") keeps lat/lng for sorting but does not exclude by distance.
  if (
    hasOriginCoords &&
    radiusMiles !== undefined &&
    !Number.isNaN(radiusMiles) &&
    !isUnlimitedSearchRadius(radiusMiles)
  ) {
    list = list.filter((d) =>
      d.locations.some(
        (loc) => distanceMiles(lat!, lng!, loc.lat, loc.lng) <= radiusMiles
      )
    );
  }

  const hasOrigin =
    lat !== undefined &&
    lng !== undefined &&
    !Number.isNaN(lat) &&
    !Number.isNaN(lng);

  const now = new Date();
  const rankable = list.map((d) => {
    let dist: number | undefined;
    if (hasOrigin) {
      dist = Math.min(
        ...d.locations.map((loc) => distanceMiles(lat!, lng!, loc.lat, loc.lng))
      );
    }
    return {
      ...d,
      isBoosted: isBoostActive(d.isBoosted, d.boostExpiresAt, now),
      distanceMiles: dist,
      exequaturVerified: d.verificationStatus === "verified",
    };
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

/** Pending patient reviews awaiting doctor Accept / Decline. */
doctorsRouter.get("/me/reviews/pending", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const pending = reviews
    .filter((r) => r.doctorId === doctorId && r.status === "pending")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((r) => toPublicReview(r as unknown as Record<string, unknown>));
  res.json(pending);
});

doctorsRouter.post("/me/reviews/:id/accept", requireDoctorAuth, (req, res) => {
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
  if (sameAsSubmitter || sameAsRecentLogin) {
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

doctorsRouter.post("/me/reviews/:id/decline", requireDoctorAuth, (req, res) => {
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

doctorsRouter.get("/me", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const doc = getDoctor(doctorId);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }
  res.json(doc);
});

doctorsRouter.post("/me/profile", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const doc = getDoctor(doctorId);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }
  const updates = req.body ?? {};
  if (typeof updates.name === "string") doc.name = updates.name.trim();
  if (typeof updates.city === "string") doc.city = updates.city.trim();
  if (typeof updates.bio === "string") doc.bio = updates.bio;
  if (typeof updates.photoUrl === "string") {
    doc.photoUrl = updates.photoUrl.trim() || undefined;
  }
  if (typeof updates.coverUrl === "string") {
    doc.coverUrl = updates.coverUrl.trim() || undefined;
  }
  if (typeof updates.gender === "string") {
    if (updates.gender === "female" || updates.gender === "male" || updates.gender === "other") {
      doc.gender = updates.gender;
    }
  }
  if (typeof updates.specialtyId === "string") {
    const spec = specialties.find((s) => s.id === updates.specialtyId);
    if (spec) {
      doc.specialtyId = spec.id;
      doc.specialtyName = spec.name;
      doc.specialtyNameEs = spec.nameEs;
      if (typeof updates.subspecialtyId === "string" && updates.subspecialtyId) {
        const sub = spec.subspecialties.find((s) => s.id === updates.subspecialtyId);
        if (sub) {
          doc.subspecialtyId = sub.id;
          doc.subspecialtyName = sub.name;
          doc.subspecialtyNameEs = sub.nameEs;
        }
      } else {
        doc.subspecialtyId = undefined;
        doc.subspecialtyName = undefined;
        doc.subspecialtyNameEs = undefined;
      }
    }
  }
  if (Array.isArray(updates.education)) {
    doc.education = updates.education.map((x: unknown) => String(x).trim()).filter(Boolean);
  } else if (typeof updates.education === "string") {
    doc.education = updates.education
      .split(/\n/)
      .map((x: string) => x.trim())
      .filter(Boolean);
  }
  if (Array.isArray(updates.languages)) {
    doc.languages = updates.languages
      .map((x: unknown) => normalizeLanguageCode(String(x)))
      .filter(Boolean);
  } else if (typeof updates.languages === "string") {
    doc.languages = updates.languages
      .split(",")
      .map((x: string) => normalizeLanguageCode(x))
      .filter(Boolean);
  }
  if (Array.isArray(updates.locations)) {
    doc.locations = updates.locations.map((loc: Record<string, unknown>, i: number) => ({
      id: typeof loc.id === "string" && loc.id ? loc.id : `loc-${doctorId}-${i + 1}`,
      doctorId,
      name: String(loc.name ?? "").trim() || "Consultorio",
      address: String(loc.address ?? "").trim(),
      city: String(loc.city ?? doc.city).trim(),
      lat: Number(loc.lat) || 0,
      lng: Number(loc.lng) || 0,
      phone: loc.phone ? String(loc.phone).trim() : undefined,
    }));
    if (doc.locations[0]?.city) doc.city = doc.locations[0].city;
  }
  if (Array.isArray(updates.hours)) {
    doc.hours = updates.hours.map((h: Record<string, unknown>) => ({
      locationId: String(h.locationId ?? ""),
      dayOfWeek: Number(h.dayOfWeek) || 0,
      openTime: String(h.openTime ?? "09:00"),
      closeTime: String(h.closeTime ?? "17:00"),
    }));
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
  res.json(doc);
});

doctorsRouter.post("/me/photo", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const doc = getDoctor(doctorId);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }
  const { mimeType, dataBase64 } = req.body ?? {};
  if (!dataBase64 || typeof dataBase64 !== "string") {
    res.status(400).json({ error: "Debes subir una foto", code: "PHOTO_REQUIRED" });
    return;
  }
  const raw = String(dataBase64).replace(/^data:[^;]+;base64,/, "");
  const buf = Buffer.from(raw, "base64");
  if (!buf.length || buf.length > 5 * 1024 * 1024) {
    res.status(400).json({ error: "Foto inválida o mayor de 5 MB", code: "PHOTO_TOO_LARGE" });
    return;
  }
  const ext =
    String(mimeType || "").includes("png") ? "png" :
    String(mimeType || "").includes("webp") ? "webp" : "jpg";
  const fs = require("fs") as typeof import("fs");
  const path = require("path") as typeof import("path");
  const dir = path.join(process.cwd(), "uploads");
  fs.mkdirSync(dir, { recursive: true });
  const safe = `${doctorId}-${Date.now()}.${ext}`;
  fs.writeFileSync(path.join(dir, safe), buf);
  const host = req.get("host") || "localhost";
  const base = process.env.PUBLIC_API_URL || `${req.protocol}://${host}`;
  doc.photoUrl = `${base.replace(/\/$/, "")}/uploads/${safe}`;
  res.json({ photoUrl: doc.photoUrl });
});


doctorsRouter.post("/me/cover", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const doc = getDoctor(doctorId);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }
  const { mimeType, dataBase64 } = req.body ?? {};
  if (!dataBase64 || typeof dataBase64 !== "string") {
    res.status(400).json({ error: "Debes subir una portada", code: "COVER_REQUIRED" });
    return;
  }
  const raw = String(dataBase64).replace(/^data:[^;]+;base64,/, "");
  const buf = Buffer.from(raw, "base64");
  if (!buf.length || buf.length > 5 * 1024 * 1024) {
    res.status(400).json({ error: "Portada inválida o mayor de 5 MB", code: "COVER_TOO_LARGE" });
    return;
  }
  const ext =
    String(mimeType || "").includes("png") ? "png" :
    String(mimeType || "").includes("webp") ? "webp" : "jpg";
  const fs = require("fs") as typeof import("fs");
  const path = require("path") as typeof import("path");
  const dir = path.join(process.cwd(), "uploads");
  fs.mkdirSync(dir, { recursive: true });
  const safe = `cover-${doctorId}-${Date.now()}.${ext}`;
  fs.writeFileSync(path.join(dir, safe), buf);
  const host = req.get("host") || "localhost";
  const base = process.env.PUBLIC_API_URL || `${req.protocol}://${host}`;
  doc.coverUrl = `${base.replace(/\/$/, "")}/uploads/${safe}`;
  res.json({ coverUrl: doc.coverUrl });
});

doctorsRouter.put("/me/hours", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const doc = getDoctor(doctorId);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }
  const hours = req.body?.hours ?? req.body ?? [];
  if (Array.isArray(hours)) {
    doc.hours = hours.map((h: Record<string, unknown>) => ({
      locationId: String(h.locationId ?? ""),
      dayOfWeek: Number(h.dayOfWeek) || 0,
      openTime: String(h.openTime ?? "09:00"),
      closeTime: String(h.closeTime ?? "17:00"),
    }));
  }
  res.json({ ok: true, hours: doc.hours, doctorId });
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


function requirePublicDoctor(id: string, res: import("express").Response) {
  const doc = getDoctor(id);
  if (!doc || !isPubliclyListed(doc)) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return null;
  }
  return doc;
}

doctorsRouter.get("/:id", (req, res) => {
  const doc = requirePublicDoctor(req.params.id, res);
  if (!doc) return;
  const doctorReviews = approvedReviews(doc.id);
  const tagCounts = countReviewTags(doctorReviews);
  const featuredTags = featuredReviewTags(doctorReviews);
  res.json({ ...doc, tagCounts, featuredTags });
});

doctorsRouter.get("/:id/locations", (req, res) => {
  const doc = requirePublicDoctor(req.params.id, res);
  if (!doc) return;
  res.json(getLocationsForDoctor(req.params.id));
});

doctorsRouter.get("/:id/slots", async (req, res) => {
  const doc = requirePublicDoctor(req.params.id, res);
  if (!doc) return;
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
  const doc = requirePublicDoctor(req.params.id, res);
  if (!doc) return;
  res.json(
    approvedReviews(req.params.id).map((r) =>
      toPublicReview(r as unknown as Record<string, unknown>)
    )
  );
});
