import { Router } from "express";
import type { AuthTokenResponse, DoctorSummary } from "@doctoresrd/shared";
import { doctors, fakeToken, nextId, toSummary } from "../data/fake";

export const authRouter = Router();

authRouter.post("/doctor/register", (req, res) => {
  const { email, password, name } = req.body ?? {};
  if (!email || !password || !name) {
    res.status(400).json({ error: "email, password, and name are required" });
    return;
  }

  const doctor: DoctorSummary = {
    id: nextId("doc"),
    name: String(name),
    email: String(email),
    gender: "other",
    specialtyId: "spec-general",
    specialtyName: "General Practice",
    city: "Santo Domingo",
    ratingsAvg: 0,
    ratingsCount: 0,
    isBoosted: false,
    scheduleFullness: 0,
    active: true,
    subscriptionStatus: "none",
  };

  // Stub: not persisted to the in-memory list (Step 9 will use DB).
  const body: AuthTokenResponse = {
    token: fakeToken("doctor"),
    doctor,
  };
  res.status(201).json(body);
});

authRouter.post("/doctor/login", (req, res) => {
  const { email, password } = req.body ?? {};
  if (!email || !password) {
    res.status(400).json({ error: "email and password are required" });
    return;
  }

  const existing = doctors.find(
    (d) => d.email?.toLowerCase() === String(email).toLowerCase()
  );
  const doctor = existing
    ? toSummary(existing)
    : ({
        id: "doc-stub",
        name: "Doctor Stub",
        email: String(email),
        gender: "other",
        specialtyId: "spec-general",
        specialtyName: "General Practice",
        city: "Santo Domingo",
        ratingsAvg: 0,
        ratingsCount: 0,
        isBoosted: false,
        scheduleFullness: 0,
        active: true,
        subscriptionStatus: "none",
      } satisfies DoctorSummary);

  const body: AuthTokenResponse = {
    token: fakeToken("doctor"),
    doctor,
  };
  res.json(body);
});

authRouter.post("/admin/login", (req, res) => {
  const { email, password } = req.body ?? {};
  if (!email || !password) {
    res.status(400).json({ error: "email and password are required" });
    return;
  }

  const body: AuthTokenResponse = {
    token: fakeToken("admin"),
    admin: { id: "admin-1", email: String(email) },
  };
  res.json(body);
});
