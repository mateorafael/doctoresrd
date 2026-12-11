/**
 * Public doctor directory: search, profile, locations, open slots and reviews.
 */
import { doctorUpdatedAt } from "../data/authStore";
import { countReviewTags, featuredReviewTags, doctorSpeaksLanguage, DEFAULT_SEARCH_RADIUS_KM, isUnlimitedSearchRadius, radiusKmFromQuery, isGender, toPublicDoctor } from "@doctoresrd/shared";
import { Router } from "express";
import { approvedReviews, doctors, distanceKm, getDoctor, getLocationsForDoctor, isPubliclyListed, toSummary } from "../data/fake";
import { ensureSlotsForQuery, refreshScheduleFullness } from "../data/slotStore";
import { isBoostActive, sortDoctorsByBoostFairness } from "../services/boostFairness";
import { extractBearer, verifyToken } from "../middleware/auth";
import { toPublicReview } from "../services/reviewSecurity";
import { calendarRouter } from "./calendar";
import { bookingCancelRouter } from "./bookingCancel";
import { doctorAgendaRouter } from "./doctorAgenda";
import { scheduleBlocksRouter } from "./scheduleBlocks";
import { withLocationLabel } from "./doctorsInput";
import { doctorMeRouter } from "./doctorsMe";
import { doctorProfileRouter } from "./doctorsProfile";

/** Public doctor routes. */
export const doctorsRouter = Router();
// Google Calendar connect/disconnect (Bearer doctor JWT)
doctorsRouter.use(calendarRouter);
// Doctor cancels a booking + patient email (Bearer doctor JWT)
doctorsRouter.use(bookingCancelRouter);
doctorsRouter.use(doctorAgendaRouter);
// Doctor blocks time (vacation, conference, hours) (Bearer doctor JWT)
doctorsRouter.use(scheduleBlocksRouter);

/** Searches doctors (specialty, city, ARS, language, distance in km). */
doctorsRouter.get("/", (req, res) => {
  const nameQ = (req.query.q ?? req.query.name)
    ? String(req.query.q ?? req.query.name).toLowerCase().trim()
    : undefined;
  // There is no city filter: legacy `?city=` is ignored. Where a doctor practices
  // is expressed by consultorio coordinates (lat/lng + radiusKm below).
  const specialty = req.query.specialty
    ? String(req.query.specialty).toLowerCase()
    : undefined;
  const subspecialty = req.query.subspecialty
    ? String(req.query.subspecialty).toLowerCase()
    : undefined;
  const genderRaw = req.query.gender
    ? String(req.query.gender).toLowerCase().trim()
    : undefined;
  if (genderRaw && !isGender(genderRaw)) {
    res.status(400).json({
      error: "Género inválido: usa female o male",
      code: "INVALID_GENDER",
    });
    return;
  }
  const gender = genderRaw;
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
  // Radius is in km everywhere (radiusKm; a legacy radiusMiles is converted once).
  // When the client sends a search origin, default to 10 km (not unlimited).
  const radiusGiven = req.query.radiusKm !== undefined || req.query.radiusMiles !== undefined;
  const radiusKm = radiusGiven
    ? (radiusKmFromQuery({ radiusKm: req.query.radiusKm, radiusMiles: req.query.radiusMiles }) ?? Number.NaN)
    : hasOriginCoords
      ? DEFAULT_SEARCH_RADIUS_KM
      : undefined;

  refreshScheduleFullness();

  let list = doctors.filter((d) => isPubliclyListed(d));

  if (nameQ) {
    list = list.filter((d) => d.name.toLowerCase().includes(nameQ));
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
  // radiusKm <= 0 ("Sin límite") keeps lat/lng for sorting but does not exclude by distance.
  if (
    hasOriginCoords &&
    radiusKm !== undefined &&
    !Number.isNaN(radiusKm) &&
    !isUnlimitedSearchRadius(radiusKm)
  ) {
    list = list.filter((d) =>
      d.locations.some((loc) => {
        if (loc.lat == null || loc.lng == null) return false;
        return distanceKm(lat!, lng!, loc.lat, loc.lng) <= radiusKm;
      })
    );
  }

  const hasOrigin =
    lat !== undefined &&
    lng !== undefined &&
    !Number.isNaN(lat) &&
    !Number.isNaN(lng);

  const now = new Date();
  const rankable = list.map((d) => {
    // Distance = nearest consultorio with coordinates (never a doctor-level city).
    let dist: number | undefined;
    let nearestLocationId: string | undefined;
    if (hasOrigin) {
      for (const loc of d.locations) {
        if (loc.lat == null || loc.lng == null) continue;
        const m = distanceKm(lat!, lng!, loc.lat, loc.lng);
        if (dist === undefined || m < dist) {
          dist = m;
          nearestLocationId = loc.id;
        }
      }
    }
    return {
      ...d,
      isBoosted: isBoostActive(d.isBoosted, d.boostExpiresAt, now),
      distanceKm: dist,
      nearestLocationId,
      exequaturVerified: d.verificationStatus === "verified",
    };
  });

  const sorted = sortDoctorsByBoostFairness(rankable, {
    useDistance: hasOrigin,
  });

  // Card place label: nearest consultorio when searching by location, else primary.
  res.json(
    sorted.map((d) => {
      const pub = toPublicDoctor(toSummary(d, d.nearestLocationId));
      const updatedAt = doctorUpdatedAt.get(d.id);
      return updatedAt ? { ...pub, updatedAt } : pub;
    })
  );
});

doctorsRouter.use(doctorMeRouter);
doctorsRouter.use(doctorProfileRouter);

/**
 * Public doctor routes only serve doctors with an active plan (item 20). An existing
 * doctor without one is "inactive": 404 PROFILE_INACTIVE (the web shows "Perfil no
 * disponible"); a missing id stays 404 DOCTOR_NOT_FOUND.
 */
function requirePublicDoctor(id: string, res: import("express").Response) {
  const doc = getDoctor(id);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return null;
  }
  if (!isPubliclyListed(doc)) {
    res.status(404).json({
      error: "Perfil no disponible. / Profile not available.",
      code: "PROFILE_INACTIVE",
    });
    return null;
  }
  return doc;
}

/** The doctor themselves (or an admin) may still view an inactive profile. */
function viewerCanSeeInactive(req: import("express").Request, doctorId: string): boolean {
  const token = extractBearer(req);
  if (!token) return false;
  try {
    const payload = verifyToken(token);
    return payload.role === "admin" || (payload.role === "doctor" && payload.sub === doctorId);
  } catch {
    return false;
  }
}

/** Profile/locations/reviews: public doctors, plus the owner's own inactive profile. */
function requireViewableDoctor(req: import("express").Request, res: import("express").Response) {
  const doc = getDoctor(req.params.id);
  if (doc && !isPubliclyListed(doc) && viewerCanSeeInactive(req, doc.id)) {
    return { doc, inactive: true };
  }
  const pub = requirePublicDoctor(req.params.id, res);
  return pub ? { doc: pub, inactive: false } : null;
}

/** Public profile. */
doctorsRouter.get("/:id", (req, res) => {
  const found = requireViewableDoctor(req, res);
  if (!found) return;
  const { doc, inactive } = found;
  const doctorReviews = approvedReviews(doc.id);
  const tagCounts = countReviewTags(doctorReviews);
  const featuredTags = featuredReviewTags(doctorReviews);
  // Private fields (email, exequátur request, …) only for the owner or an admin.
  const profile = viewerCanSeeInactive(req, doc.id)
    ? withLocationLabel(doc)
    : toPublicDoctor(withLocationLabel(doc));
  res.json({
    ...profile,
    tagCounts,
    featuredTags,
    ...(inactive ? { inactive: true } : {}),
  });
});

/** Locations. */
doctorsRouter.get("/:id/locations", (req, res) => {
  const found = requireViewableDoctor(req, res);
  if (!found) return;
  res.json(getLocationsForDoctor(req.params.id));
});

/** Open slots for a week. */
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

/** Published reviews. */
doctorsRouter.get("/:id/reviews", (req, res) => {
  const found = requireViewableDoctor(req, res);
  if (!found) return;
  res.json(
    approvedReviews(req.params.id).map((r) =>
      toPublicReview(r as unknown as Record<string, unknown>)
    )
  );
});
