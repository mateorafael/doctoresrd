import { Router } from "express";
import type { Review } from "@doctoresrd/shared";
import { sanitizeReviewTags } from "@doctoresrd/shared";
import { getDoctor, isPubliclyListed, nextId, reviews } from "../data/fake";

export const reviewsRouter = Router();

reviewsRouter.post("/", (req, res) => {
  const { doctorId, stars, comment, patientDisplayName, bookingId, tags } =
    req.body ?? {};

  if (!doctorId || !comment || !patientDisplayName) {
    res.status(400).json({
      error: "doctorId, comment, and patientDisplayName are required",
    });
    return;
  }

  // Stars are optional/legacy — product is tag + text only. Accept if provided.
  let starNum: number | undefined;
  if (stars !== undefined && stars !== null && stars !== "") {
    starNum = Number(stars);
    if (!Number.isInteger(starNum) || starNum < 1 || starNum > 5) {
      res.status(400).json({ error: "stars must be an integer 1–5 when provided" });
      return;
    }
  }

  const doc = getDoctor(String(doctorId));
  if (!doc || !isPubliclyListed(doc)) {
    res.status(404).json({ error: "Doctor not found" });
    return;
  }

  const cleanTags = sanitizeReviewTags(tags);

  const review: Review = {
    id: nextId("rev"),
    doctorId: String(doctorId),
    stars: starNum,
    comment: String(comment),
    patientDisplayName: String(patientDisplayName),
    bookingId: bookingId ? String(bookingId) : undefined,
    createdAt: new Date().toISOString(),
    tags: cleanTags,
  };

  reviews.push(review);

  // Keep ratingsCount as review count for "N reviews" links (not star average).
  doc.ratingsCount = reviews.filter((r) => r.doctorId === doc.id).length;

  res.status(201).json(review);
});
