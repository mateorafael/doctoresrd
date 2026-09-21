import { Router } from "express";
import { specialties } from "../data/fake";

export const specialtiesRouter = Router();

specialtiesRouter.get("/", (_req, res) => {
  res.json(specialties);
});
