import { Router } from "express";
import type { Review } from "@doctoresrd/shared";
import { sanitizeReviewTags } from "@doctoresrd/shared";
import {
  getDoctor,
  isPubliclyListed,
  nextId,
  recountApprovedRatings,
  reviews,
} from "../data/fake";
import { tryGetDoctorAuth } from "../middleware/auth";
import {
  getClientIp,
  getOptionalFingerprint,
  hashClientIp,
  toPublicReview,
} from "../services/reviewSecurity";

export const reviewsRouter = Router();

reviewsRouter.post("/", (req, res) => {
  const doctorAuth = tryGetDoctorAuth(req);
  if (doctorAuth) {
    res.status(403).json({
      error:
        "Los médicos no pueden dejar reseñas. Cierra la sesión del portal médico para escribir una reseña como paciente.",
      code: "DOCTOR_CANNOT_REVIEW",
    });
    return;
  }

  const { doctorId, stars, comment, patientDisplayName, bookingId, tags } =
    req.body ?? {};

  if (!doctorId || !comment || !patientDisplayName) {
    res.status(400).json({
      error: "Se requieren doctorId, comentario y nombre del paciente",
      code: "MISSING_FIELDS",
    });
    return;
  }

  // Stars are optional/legacy — product is tag + text only. Accept if provided.
  let starNum: number | undefined;
  if (stars !== undefined && stars !== null && stars !== "") {
    starNum = Number(stars);
    if (!Number.isInteger(starNum) || starNum < 1 || starNum > 5) {
      res.status(400).json({
        error: "stars debe ser un entero entre 1 y 5 si se envía",
        code: "INVALID_STARS",
      });
      return;
    }
  }

  const doc = getDoctor(String(doctorId));
  if (!doc || !isPubliclyListed(doc)) {
    res.status(404).json({
      error: doc ? "Perfil no disponible" : "Médico no encontrado",
      code: doc ? "PROFILE_INACTIVE" : "DOCTOR_NOT_FOUND",
    });
    return;
  }

  const cleanTags = sanitizeReviewTags(tags);
  const clientIp = getClientIp(req);
  const submitterIpHash = clientIp ? hashClientIp(clientIp) : undefined;
  const submitterFingerprint = getOptionalFingerprint(req);

  const review: Review = {
    id: nextId("rev"),
    doctorId: String(doctorId),
    stars: starNum,
    comment: String(comment),
    patientDisplayName: String(patientDisplayName),
    bookingId: bookingId ? String(bookingId) : undefined,
    createdAt: new Date().toISOString(),
    tags: cleanTags,
    status: "pending",
    submitterIpHash,
    submitterFingerprint,
  };

  reviews.push(review);

  // Public ratingsCount only includes approved reviews.
  recountApprovedRatings(doc.id);

  res.status(201).json(toPublicReview(review as unknown as Record<string, unknown>));
});
