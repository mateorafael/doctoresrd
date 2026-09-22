import { Router } from "express";
import type { Review } from "@doctoresrd/shared";
import { getDoctor, isPubliclyListed, nextId, reviews } from "../data/fake";

export const reviewsRouter = Router();

reviewsRouter.post("/", (req, res) => {
  const { doctorId, stars, comment, patientDisplayName, bookingId, tags } =
    req.body ?? {};

  if (!doctorId || stars === undefined || !comment || !patientDisplayName) {
    res.status(400).json({
      error: "doctorId, stars, comment, and patientDisplayName are required",
    });
    return;
  }

  const starNum = Number(stars);
  if (!Number.isInteger(starNum) || starNum < 1 || starNum > 5) {
    res.status(400).json({ error: "stars must be an integer 1–5" });
    return;
  }

  const doc = getDoctor(String(doctorId));
  if (!doc || !isPubliclyListed(doc)) {
    res.status(404).json({ error: "Doctor not found" });
    return;
  }

  const review: Review = {
    id: nextId("rev"),
    doctorId: String(doctorId),
    stars: starNum,
    comment: String(comment),
    patientDisplayName: String(patientDisplayName),
    bookingId: bookingId ? String(bookingId) : undefined,
    createdAt: new Date().toISOString(),
    tags: Array.isArray(tags)
      ? tags.map((x: unknown) => String(x)).filter(Boolean)
      : [],
  };

  reviews.push(review);
  res.status(201).json(review);
});
