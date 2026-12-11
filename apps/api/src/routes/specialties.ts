/**
 * Medical specialties list.
 */
import { Router } from "express";
import { specialties } from "../data/fake";

/** Specialty routes. */
export const specialtiesRouter = Router();

/** All specialties. */
specialtiesRouter.get("/", (_req, res) => {
  res.json(specialties);
});
