/** Split out of doctors.ts (pure refactor, no behavior change). POST /me/profile, /me/photo, /me/cover. */
import { PROFILE_URL_FIELDS, normalizeProfileUrlField, type ProfileUrlField, sanitizeLanguageList, parseGenderInput, parseEducationInput, type EducationEntry, type Gender, normalizeWhatsapp } from "@doctoresrd/shared";
import { doctors, getDoctor, specialties } from "../data/fake";
import { requireDoctorAuth } from "../middleware/auth";
import { LOCATION_FIELD_MAX } from "../services/locationInput";
import { MAX_MEDIA_BYTES, getMediaStore, publicApiBase, sniffImageMime, type MediaKind } from "../services/media";
import { MAX_LOCATIONS_PER_DOCTOR, PROFILE_BIO_MAX, PROFILE_NAME_MAX, educationErrorMessage, optionalLocationCity, parseHoursInput, parseImageUrl, profileUrlErrorMessage, withLocationLabel } from "./doctorsInput";
import { Router } from "express";

/** Doctor profile editing routes. */
export const doctorProfileRouter = Router();

/** Saves the profile. */
doctorProfileRouter.post("/me/profile", requireDoctorAuth, (req, res) => {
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

/** Profile photo upload. */
doctorProfileRouter.post("/me/photo", requireDoctorAuth, (req, res, next) => {
  imageUploadHandler("photo")(req, res).catch(next);
});

/** Cover image upload. */
doctorProfileRouter.post("/me/cover", requireDoctorAuth, (req, res, next) => {
  imageUploadHandler("cover")(req, res).catch(next);
});
