import { Router } from "express";
import { doctors, getDoctor, toSummary } from "../data/fake";

export const adminRouter = Router();

adminRouter.get("/doctors", (_req, res) => {
  res.json(doctors.map(toSummary));
});

adminRouter.patch("/doctors/:id", (req, res) => {
  const doc = getDoctor(req.params.id);
  if (!doc) {
    res.status(404).json({ error: "Doctor not found" });
    return;
  }

  if (typeof req.body?.active === "boolean") {
    doc.active = req.body.active;
  }

  res.json(toSummary(doc));
});
