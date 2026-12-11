/**
 * Patient reviews of doctors (logged-in patients only).
 */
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
import { tryGetAuth } from "../middleware/auth";
import { getPatient } from "../data/accountStore";
import {
  getClientIp,
  getOptionalFingerprint,
  hashClientIp,
  toPublicReview,
} from "../services/reviewSecurity";

import { rateLimitByIp } from "../services/rateLimit";

/** Review routes. */
export const reviewsRouter = Router();

const REVIEW_COMMENT_MAX = 2000;
/** Per IP: at most 5 reviews per hour (spam / rating manipulation). */
const reviewLimiter = rateLimitByIp({
  limit: 5,
  windowMs: 60 * 60 * 1000,
  message: "Enviaste demasiadas reseñas seguidas. Intenta más tarde.",
  name: "reviews.reviewLimiter",
});

/** "María del Carmen Pérez Gómez" → "María G."; a single word stays as is. */
export function publicReviewerName(full: string): string {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "Paciente";
  const first = parts[0]!.slice(0, 30);
  if (parts.length === 1) return first;
  const initial = Array.from(parts[parts.length - 1]!)[0]!.toLocaleUpperCase("es");
  return `${first} ${initial}.`;
}

/** Submits a review (pending the doctor's acceptance). */
reviewsRouter.post("/", reviewLimiter, (req, res) => {
  // Reviews require a logged-in patient account (phase 4): the review is linked
  // to the account (patientId, never public). Older anonymous reviews stay
  // displayed; new anonymous submissions are refused.
  const auth = tryGetAuth(req);
  const doctorAuth = auth?.role === "doctor" ? auth : null;
  const patient = auth?.role === "patient" ? getPatient(auth.sub) : undefined;
  if (auth && (auth.role === "pharmacy" || auth.role === "laboratory")) {
    res.status(403).json({
      error: "Las farmacias y laboratorios no pueden dejar reseñas. Inicia sesión como paciente.",
      code: "ACCOUNT_CANNOT_REVIEW",
    });
    return;
  }
  if (auth && auth.role === "admin") {
    res.status(403).json({
      error: "Las cuentas de administrador no pueden dejar reseñas. Inicia sesión como paciente.",
      code: "ACCOUNT_CANNOT_REVIEW",
    });
    return;
  }
  if (doctorAuth) {
    res.status(403).json({
      error:
        "Los médicos no pueden dejar reseñas. Cierra la sesión del portal médico para escribir una reseña como paciente.",
      code: "DOCTOR_CANNOT_REVIEW",
    });
    return;
  }
  if (!patient || !patient.active) {
    res.status(401).json({
      error: "Inicia sesión como paciente para dejar una reseña.",
      code: "PATIENT_LOGIN_REQUIRED",
    });
    return;
  }

  const { doctorId, stars, comment, bookingId, tags } = req.body ?? {};
  // The public name always comes from the account (first name + last initial); a name sent by the client is ignored.
  const patientDisplayName = publicReviewerName(patient.name);

  if (!doctorId || !comment) {
    res.status(400).json({
      error: "Se requieren doctorId y comentario",
      code: "MISSING_FIELDS",
    });
    return;
  }

  if (
    typeof comment !== "string" ||
    comment.length > REVIEW_COMMENT_MAX ||
    (bookingId !== undefined && bookingId !== null && String(bookingId).length > 100)
  ) {
    res.status(400).json({
      error: `La reseña puede tener hasta ${REVIEW_COMMENT_MAX} caracteres.`,
      code: "REVIEW_TOO_LONG",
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
    patientId: patient.id,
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
