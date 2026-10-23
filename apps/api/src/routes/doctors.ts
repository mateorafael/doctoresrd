import { findPatientByCedula, getPatient } from "../data/accountStore";
import type { Booking } from "@doctoresrd/shared";
import { doctorUpdatedAt } from "../data/authStore";
import {
  PROFILE_URL_FIELDS,
  normalizeProfileUrlField,
  type ProfileUrlField,
  countReviewTags,
  featuredReviewTags,
  doctorSpeaksLanguage,
  sanitizeLanguageList,
  DEFAULT_SEARCH_RADIUS_KM,
  doctorLocationLabel,
  isUnlimitedSearchRadius,
  radiusKmFromQuery,
  isGender,
  parseGenderInput,
  parseEducationInput,
  EDUCATION_MAX_ENTRIES,
  EDUCATION_INSTITUTION_MAX_LENGTH,
  type EducationEntry,
  type EducationErrorCode,
  type Gender,
  addDaysToDateKey,
  dateKeyFromInput,
  drDayStart,
  isValidInstant,
  sortBookingsForList,
  toDrWallClock,
  toPublicDoctor,
  normalizeWhatsapp,
} from "@doctoresrd/shared";
import { Router } from "express";
import {
  approvedReviews,
  bookings,
  doctors,
  distanceKm,
  getDoctor,
  getLocationsForDoctor,
  isPubliclyListed,
  nextId,
  recountApprovedRatings,
  reviews,
  toSummary,
  specialties,
} from "../data/fake";
import {
  ensureSlotsForQuery,
  generateSlotsForDoctor,
  listSlotsForDoctor,
  refreshScheduleFullness,
  setWeekAvailability,
  deleteSlotsForLocation,
} from "../data/slotStore";
import { DEFAULT_GENERATE_DAYS, SLOT_LENGTH_MINUTES } from "../services/constants";
import { isBoostActive, sortDoctorsByBoostFairness } from "../services/boostFairness";
import { extractBearer, requireDoctorAuth, verifyToken } from "../middleware/auth";
import {
  doctorHasLoginIpMatch,
  getClientIp,
  hashClientIp,
  ipHashesMatch,
  toPublicReview,
} from "../services/reviewSecurity";
import { calendarRouter } from "./calendar";
import { bookingCancelRouter } from "./bookingCancel";
import { doctorAgendaRouter } from "./doctorAgenda";
import { scheduleBlocksRouter } from "./scheduleBlocks";
import { deleteBlocksForLocation } from "../data/blockStore";
import { LOCATION_FIELD_MAX, parseLocationInput } from "../services/locationInput";
import { safeHttpUrl } from "@doctoresrd/shared";

/** Input caps (security hardening: no unbounded strings/arrays from clients). */
export const PROFILE_NAME_MAX = 120;
export const PROFILE_BIO_MAX = 4000;
export const MAX_LOCATIONS_PER_DOCTOR = 20;
export const MAX_HOURS_ROWS = 200;
export const MAX_ENABLED_STARTS = 7 * 24 * 4;
export const MAX_GENERATE_DAYS = 120;
const HM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Weekly hours rows from a client: bounded, day 0–6, "HH:MM" times. Null = invalid. */
function parseHoursInput(raw: unknown[]): import("@doctoresrd/shared").WeeklyHours[] | null {
  if (raw.length > MAX_HOURS_ROWS) return null;
  const out: import("@doctoresrd/shared").WeeklyHours[] = [];
  for (const item of raw) {
    const h = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const dayOfWeek = Number(h.dayOfWeek) || 0;
    const openTime = String(h.openTime ?? "09:00");
    const closeTime = String(h.closeTime ?? "17:00");
    const locationId = String(h.locationId ?? "").slice(0, 100);
    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) return null;
    if (!HM_RE.test(openTime) || !HM_RE.test(closeTime)) return null;
    out.push({ locationId, dayOfWeek, openTime, closeTime });
  }
  return out;
}

/** Photo/cover URL from a client: blank clears it; otherwise an absolute http(s) URL. */
function parseImageUrl(raw: string): { ok: true; value: string | undefined } | { ok: false } {
  const v = raw.trim();
  if (!v) return { ok: true, value: undefined };
  const safe = safeHttpUrl(v);
  return safe ? { ok: true, value: v } : { ok: false };
}
import { MAX_MEDIA_BYTES, getMediaStore, publicApiBase, sniffImageMime, type MediaKind } from "../services/media";

export const doctorsRouter = Router();

/** Profile + place label derived from its consultorios (no doctor-level city). */
function withLocationLabel<T extends { locations: Parameters<typeof doctorLocationLabel>[0] }>(
  doc: T
): T & { locationLabel?: string } {
  return { ...doc, locationLabel: doctorLocationLabel(doc.locations) };
}

/** Optional city part of a consultorio address; blank → undefined. */
function optionalLocationCity(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const v = raw.trim();
  return v || undefined;
}

function educationErrorMessage(code: EducationErrorCode, index?: number): string {
  const row = index !== undefined ? ` (fila ${index + 1})` : "";
  switch (code) {
    case "EDUCATION_TOO_MANY":
      return `Formación: máximo ${EDUCATION_MAX_ENTRIES} instituciones`;
    case "EDUCATION_INSTITUTION_REQUIRED":
      return `Formación: escribe el nombre de la universidad u hospital${row}`;
    case "EDUCATION_TOO_LONG":
      return `Formación: máximo ${EDUCATION_INSTITUTION_MAX_LENGTH} caracteres por campo${row}`;
    case "EDUCATION_INVALID_YEAR":
      return `Formación: año inválido${row}`;
    case "EDUCATION_YEAR_ORDER":
      return `Formación: el año de inicio no puede ser posterior al año de fin${row}`;
    default:
      return "Formación inválida";
  }
}

function profileUrlErrorMessage(field: ProfileUrlField): string {
  switch (field) {
    case "instagramUrl":
      return "Instagram inválido: escribe tu usuario (@usuario) o el enlace instagram.com/usuario, sin espacios";
    case "publicationsUrl":
      return "Enlace de publicaciones inválido: escribe una dirección como pubmed.ncbi.nlm.nih.gov/..., sin espacios";
    default:
      return "Sitio web inválido: escribe una dirección como miclinica.com, sin espacios";
  }
}

// Google Calendar connect/disconnect (Bearer doctor JWT)
doctorsRouter.use(calendarRouter);
// Doctor cancels a booking + patient email (Bearer doctor JWT)
doctorsRouter.use(bookingCancelRouter);
doctorsRouter.use(doctorAgendaRouter);
// Doctor blocks time (vacation, conference, hours) (Bearer doctor JWT)
doctorsRouter.use(scheduleBlocksRouter);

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

/** Older bookings made while logged in carry no cédula: take it from the patient account (or its tutor's). */
function withAccountCedula(b: Booking): Booking {
  const p = b.patientId ? getPatient(b.patientId) : undefined;
  if (!p) return b;
  if (p.cedula) return { ...b, cedula: p.cedula, cedulaIsGuardian: false };
  const g = p.guardianPatientId ? getPatient(p.guardianPatientId) : undefined;
  return g?.cedula ? { ...b, cedula: g.cedula, cedulaIsGuardian: true } : b;
}

// Protected /me/* routes (Bearer JWT required)
doctorsRouter.get("/me/bookings", requireDoctorAuth, (req, res) => {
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
  res.json(withLocationLabel(doc));
});

doctorsRouter.post("/me/profile", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const doc = getDoctor(doctorId);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }
  const updates = req.body ?? {};
  // Validate before mutating anything so a bad gender leaves the profile untouched.
  let nextGender: Gender | null | undefined;
  if ("gender" in updates && updates.gender !== undefined) {
    const parsed = parseGenderInput(updates.gender);
    if (!parsed.ok) {
      res.status(400).json({
        error: "Género inválido: usa female, male o null",
        code: parsed.code,
      });
      return;
    }
    nextGender = parsed.value;
  }
  let nextEducation: EducationEntry[] | undefined;
  if ("education" in updates && updates.education !== undefined) {
    const parsedEdu = parseEducationInput(updates.education);
    if (!parsedEdu.ok) {
      res.status(400).json({
        error: educationErrorMessage(parsedEdu.code, parsedEdu.index),
        code: parsedEdu.code,
        index: parsedEdu.index,
      });
      return;
    }
    nextEducation = parsedEdu.value;
  }
  // Profile links: "miclinica.com" → "https://www.miclinica.com", "@usuario" → Instagram URL.
  const nextUrls: Partial<Record<ProfileUrlField, string | undefined>> = {};
  for (const key of PROFILE_URL_FIELDS) {
    if (!(key in updates)) continue;
    const parsedUrl = normalizeProfileUrlField(key, updates[key]);
    if (!parsedUrl.ok) {
      res.status(400).json({
        error: profileUrlErrorMessage(key),
        code: parsedUrl.code,
        field: key,
      });
      return;
    }
    nextUrls[key] = parsedUrl.value;
  }
  // WhatsApp (optional): digits with country code; public only when the doctor ticks the box.
  let nextWhatsapp: string | undefined;
  let whatsappTouched = false;
  const waKey = "whatsappNumber" in updates ? "whatsappNumber" : "whatsapp" in updates ? "whatsapp" : null;
  if (waKey) {
    const parsedWa = normalizeWhatsapp(updates[waKey]);
    if (!parsedWa.ok) {
      res.status(400).json({
        error: "WhatsApp inválido: escribe un número dominicano (809, 829 o 849) o uno internacional con + y el código de país, por ejemplo +1 809 555 1234.",
        code: parsedWa.code,
        field: "whatsappNumber",
      });
      return;
    }
    nextWhatsapp = parsedWa.value;
    whatsappTouched = true;
  }
  if ("whatsappPublic" in updates && typeof updates.whatsappPublic !== "boolean") {
    res.status(400).json({ error: "El campo «mostrar WhatsApp públicamente» no es válido.", code: "INVALID_WHATSAPP_PUBLIC", field: "whatsappPublic" });
    return;
  }
  const finalWhatsapp = whatsappTouched ? nextWhatsapp : doc.whatsappNumber;
  const finalWhatsappPublic = !finalWhatsapp ? false : "whatsappPublic" in updates ? updates.whatsappPublic === true : Boolean(doc.whatsappPublic);
  if ("whatsappPublic" in updates && updates.whatsappPublic === true && !finalWhatsapp) {
    res.status(400).json({ error: "Escribe tu número de WhatsApp para poder mostrarlo en tu perfil.", code: "WHATSAPP_REQUIRED", field: "whatsappNumber" });
    return;
  }
  if (typeof updates.name === "string" && (!updates.name.trim() || updates.name.trim().length > PROFILE_NAME_MAX)) {
    res.status(400).json({ error: `Escribe tu nombre (máximo ${PROFILE_NAME_MAX} caracteres).`, code: "INVALID_NAME" });
    return;
  }
  if (typeof updates.bio === "string" && updates.bio.length > PROFILE_BIO_MAX) {
    res.status(400).json({ error: `La biografía no puede pasar de ${PROFILE_BIO_MAX} caracteres.`, code: "BIO_TOO_LONG" });
    return;
  }
  const nextImages: Partial<Record<"photoUrl" | "coverUrl", string | undefined>> = {};
  for (const key of ["photoUrl", "coverUrl"] as const) {
    if (typeof updates[key] !== "string") continue;
    const parsedImg = parseImageUrl(updates[key]);
    if (!parsedImg.ok) {
      res.status(400).json({ error: "La imagen debe ser un enlace http(s) válido.", code: "INVALID_IMAGE_URL", field: key });
      return;
    }
    nextImages[key] = parsedImg.value;
  }
  let nextHours: import("@doctoresrd/shared").WeeklyHours[] | undefined;
  if (Array.isArray(updates.hours)) {
    const parsedHours = parseHoursInput(updates.hours);
    if (!parsedHours) {
      res.status(400).json({ error: "Horario inválido.", code: "INVALID_HOURS" });
      return;
    }
    nextHours = parsedHours;
  }
  if (Array.isArray(updates.locations)) {
    const tooLong = (v: unknown, max: number) => typeof v === "string" && v.trim().length > max;
    const badLoc =
      updates.locations.length > MAX_LOCATIONS_PER_DOCTOR ||
      updates.locations.some(
        (loc: unknown) =>
          !loc ||
          typeof loc !== "object" ||
          tooLong((loc as Record<string, unknown>).name, LOCATION_FIELD_MAX.name) ||
          tooLong((loc as Record<string, unknown>).address, LOCATION_FIELD_MAX.address) ||
          tooLong((loc as Record<string, unknown>).city, LOCATION_FIELD_MAX.city) ||
          tooLong((loc as Record<string, unknown>).phone, LOCATION_FIELD_MAX.phone)
      );
    if (badLoc) {
      res.status(400).json({ error: "Consultorios inválidos o demasiado largos.", code: "INVALID_LOCATIONS" });
      return;
    }
  }
  if (typeof updates.name === "string") doc.name = updates.name.trim();
  // `city` is no longer a doctor field: ignored if an old client still sends it.
  if (typeof updates.bio === "string") doc.bio = updates.bio;
  for (const [key, value] of Object.entries(nextImages) as ["photoUrl" | "coverUrl", string | undefined][]) {
    doc[key] = value;
  }
  if (nextGender !== undefined) doc.gender = nextGender;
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
  if (nextEducation !== undefined) doc.education = nextEducation;
  if (Array.isArray(updates.languages) || typeof updates.languages === "string") {
    // Codes from the picker (or legacy comma text): alias → code, de-duplicated.
    doc.languages = sanitizeLanguageList(updates.languages);
  }
  if (Array.isArray(updates.locations)) {
    const ownLocationIds = new Set(doc.locations.map((l) => l.id));
    const locationIdTaken = (id: string) =>
      doctors.some((d) => d.id !== doctorId && d.locations.some((l) => l.id === id));
    doc.locations = updates.locations.map((loc: Record<string, unknown>, i: number) => {
      const latRaw = loc.lat;
      const lngRaw = loc.lng;
      const lat =
        latRaw === undefined || latRaw === null || latRaw === ""
          ? undefined
          : Number(latRaw);
      const lng =
        lngRaw === undefined || lngRaw === null || lngRaw === ""
          ? undefined
          : Number(lngRaw);
      return {
        // Keep an id only if it is one of this doctor's consultorios (ids are global).
        id:
          typeof loc.id === "string" && loc.id && (ownLocationIds.has(loc.id) || !locationIdTaken(loc.id))
            ? loc.id
            : `loc-${doctorId}-${i + 1}`,
        doctorId,
        name: String(loc.name ?? "").trim() || "Consultorio",
        address: String(loc.address ?? "").trim(),
        city: optionalLocationCity(loc.city),
        lat: lat !== undefined && Number.isFinite(lat) ? lat : undefined,
        lng: lng !== undefined && Number.isFinite(lng) ? lng : undefined,
        phone: loc.phone ? String(loc.phone).trim() : undefined,
      };
    });
  }
  if (nextHours) doc.hours = nextHours;
  for (const [key, value] of Object.entries(nextUrls) as [ProfileUrlField, string | undefined][]) {
    doc[key] = value;
  }
  if (whatsappTouched || "whatsappPublic" in updates) {
    doc.whatsappNumber = finalWhatsapp;
    doc.whatsappPublic = finalWhatsappPublic;
  }
  res.json(withLocationLabel(doc));
});

/** Shared handler for POST /me/photo and /me/cover (base64 JSON body, ≤5 MB). */
function imageUploadHandler(kind: MediaKind) {
  const labels =
    kind === "photo"
      ? { required: "Debes subir una foto", requiredCode: "PHOTO_REQUIRED", tooLarge: "Foto inválida o mayor de 5 MB", tooLargeCode: "PHOTO_TOO_LARGE", field: "photoUrl" as const }
      : { required: "Debes subir una portada", requiredCode: "COVER_REQUIRED", tooLarge: "Portada inválida o mayor de 5 MB", tooLargeCode: "COVER_TOO_LARGE", field: "coverUrl" as const };
  return async (req: import("express").Request, res: import("express").Response) => {
    const doctorId = req.auth!.sub;
    const doc = getDoctor(doctorId);
    if (!doc) {
      res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
      return;
    }
    const { mimeType, dataBase64 } = req.body ?? {};
    if (!dataBase64 || typeof dataBase64 !== "string") {
      res.status(400).json({ error: labels.required, code: labels.requiredCode });
      return;
    }
    void mimeType; // client-declared type is not trusted; the bytes decide
    const raw = String(dataBase64).replace(/^data:[^;]+;base64,/, "");
    const buf = Buffer.from(raw, "base64");
    if (!buf.length || buf.length > MAX_MEDIA_BYTES) {
      res.status(400).json({ error: labels.tooLarge, code: labels.tooLargeCode });
      return;
    }
    const sniffed = sniffImageMime(buf);
    if (!sniffed) {
      res.status(400).json({
        error: "Formato de imagen no permitido: sube una foto JPG, PNG o WebP.",
        code: "UNSUPPORTED_IMAGE_TYPE",
      });
      return;
    }
    // Disk in fake mode; Postgres (bytea, served at /media/:id) in database mode.
    const saved = await getMediaStore().save({
      doctorId,
      kind,
      mimeType: sniffed,
      data: buf,
      baseUrl: publicApiBase(req),
    });
    doc[labels.field] = saved.url;
    res.json({ [labels.field]: saved.url });
  };
}

doctorsRouter.post("/me/photo", requireDoctorAuth, (req, res, next) => {
  imageUploadHandler("photo")(req, res).catch(next);
});

doctorsRouter.post("/me/cover", requireDoctorAuth, (req, res, next) => {
  imageUploadHandler("cover")(req, res).catch(next);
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
    const parsedHours = parseHoursInput(hours);
    if (!parsedHours) {
      res.status(400).json({ error: "Horario inválido.", code: "INVALID_HOURS" });
      return;
    }
    doc.hours = parsedHours;
  }
  res.json({ ok: true, hours: doc.hours, doctorId });
});

doctorsRouter.get("/me/locations", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  res.json(getLocationsForDoctor(doctorId));
});

doctorsRouter.post("/me/locations", requireDoctorAuth, (req, res) => {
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

doctorsRouter.put("/me/locations/:id", requireDoctorAuth, (req, res) => {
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

doctorsRouter.delete("/me/locations/:id", requireDoctorAuth, (req, res) => {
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

doctorsRouter.get("/me/slots", requireDoctorAuth, (req, res) => {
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
doctorsRouter.put("/me/availability", requireDoctorAuth, (req, res) => {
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

doctorsRouter.get("/:id/locations", (req, res) => {
  const found = requireViewableDoctor(req, res);
  if (!found) return;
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
  const found = requireViewableDoctor(req, res);
  if (!found) return;
  res.json(
    approvedReviews(req.params.id).map((r) =>
      toPublicReview(r as unknown as Record<string, unknown>)
    )
  );
});

/** Collapse enabled slot starts into WeeklyHours rows (Dominican wall clock). */
function deriveWeeklyHoursFromStarts(
  locationId: string,
  enabledStarts: string[]
): import("@doctoresrd/shared").WeeklyHours[] {
  const byDay = new Map<number, number[]>();
  for (const iso of enabledStarts) {
    if (!isValidInstant(iso)) continue;
    const w = toDrWallClock(iso);
    const mins = w.hour * 60 + w.minute;
    const dow = w.dayOfWeek;
    const list = byDay.get(dow) ?? [];
    list.push(mins);
    byDay.set(dow, list);
  }
  const pad = (n: number) => (n < 10 ? `0${n}` : String(n));
  const toHm = (mins: number) => `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
  const length = SLOT_LENGTH_MINUTES;
  const hours: import("@doctoresrd/shared").WeeklyHours[] = [];
  for (const [dow, minsList] of byDay) {
    const sorted = [...new Set(minsList)].sort((a, b) => a - b);
    if (!sorted.length) continue;
    let rangeStart = sorted[0]!;
    let prev = sorted[0]!;
    for (let i = 1; i < sorted.length; i++) {
      const m = sorted[i]!;
      if (m === prev + length) {
        prev = m;
        continue;
      }
      hours.push({
        locationId,
        dayOfWeek: dow,
        openTime: toHm(rangeStart),
        closeTime: toHm(prev + length),
      });
      rangeStart = m;
      prev = m;
    }
    hours.push({
      locationId,
      dayOfWeek: dow,
      openTime: toHm(rangeStart),
      closeTime: toHm(prev + length),
    });
  }
  return hours;
}
