import { Router } from "express";
import type { AuthTokenResponse } from "@doctoresrd/shared";
import {
  findDoctorCredByEmail,
  getAdminUsername,
  registerDoctorUser,
  validateAdminLogin,
  verifyPassword,
} from "../data/authStore";
import { getDoctor, toSummary } from "../data/fake";
import { signToken } from "../middleware/auth";
import {
  getClientIp,
  recordDoctorLoginIp,
} from "../services/reviewSecurity";

export const authRouter = Router();

authRouter.post("/doctor/register", async (req, res) => {
  const { email, password, name } = req.body ?? {};
  if (!email || !password || !name) {
    res.status(400).json({
      error: "email, password, and name are required",
      code: "MISSING_FIELDS",
    });
    return;
  }
  if (String(password).length < 8) {
    res.status(400).json({
      error: "password must be at least 8 characters",
      code: "WEAK_PASSWORD",
    });
    return;
  }

  try {
    const profile = await registerDoctorUser({
      email: String(email),
      password: String(password),
      name: String(name),
    });
    const token = signToken({
      sub: profile.id,
      role: "doctor",
      email: profile.email!,
    });
    recordDoctorLoginIp(profile.id, getClientIp(req));
    const body: AuthTokenResponse = {
      token,
      doctor: toSummary(profile),
    };
    res.status(201).json(body);
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "EMAIL_TAKEN") {
      res.status(409).json({ error: "Email already registered", code });
      return;
    }
    res.status(500).json({ error: "Registration failed" });
  }
});

authRouter.post("/doctor/login", async (req, res) => {
  const { email, password } = req.body ?? {};
  if (!email || !password) {
    res.status(400).json({
      error: "email and password are required",
      code: "MISSING_FIELDS",
    });
    return;
  }

  const cred = findDoctorCredByEmail(String(email));
  if (!cred || !(await verifyPassword(String(password), cred.passwordHash))) {
    res.status(401).json({ error: "Invalid email or password", code: "INVALID_CREDENTIALS" });
    return;
  }

  const doc = getDoctor(cred.doctorId);
  if (!doc) {
    res.status(401).json({ error: "Invalid email or password", code: "INVALID_CREDENTIALS" });
    return;
  }

  const token = signToken({
    sub: doc.id,
    role: "doctor",
    email: cred.email,
  });
  recordDoctorLoginIp(doc.id, getClientIp(req));
  const body: AuthTokenResponse = {
    token,
    doctor: toSummary(doc),
  };
  res.json(body);
});

authRouter.post("/admin/login", (req, res) => {
  // Accept username (preferred) or legacy email field as the admin username.
  const username = String(req.body?.username ?? req.body?.email ?? "").trim();
  const password = String(req.body?.password ?? "");
  if (!username || !password) {
    res.status(400).json({
      error: "username and password are required",
      code: "MISSING_FIELDS",
    });
    return;
  }

  if (!validateAdminLogin(username, password)) {
    res.status(401).json({
      error: "Invalid username or password",
      code: "INVALID_CREDENTIALS",
    });
    return;
  }

  const adminUsername = getAdminUsername();
  const token = signToken({
    sub: "admin-1",
    role: "admin",
    email: adminUsername,
  });
  const body: AuthTokenResponse = {
    token,
    admin: { id: "admin-1", username: adminUsername },
  };
  res.json(body);
});
