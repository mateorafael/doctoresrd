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
  hashClientIp,
  recordDoctorLoginIp,
} from "../services/reviewSecurity";
import { recordEvent } from "../observability/events";
import { maskEmail } from "../observability/redact";
import { SlidingWindowRateLimiter } from "../services/rateLimit";

/**
 * auth.login_failed is rate-aware: at most LOGIN_FAIL_EVENTS_PER_IP events per IP
 * per 15 minutes (a password-guessing bot can't flood the Registro), plus one
 * "more attempts suppressed" note. Never records the password.
 */
export const LOGIN_FAIL_EVENTS_PER_IP = 5;
export const loginFailEventLimiter = new SlidingWindowRateLimiter(LOGIN_FAIL_EVENTS_PER_IP, 15 * 60 * 1000);
const suppressedNoted = new Set<string>();

export function recordLoginFailed(
  req: import("express").Request,
  kind: "doctor" | "admin",
  user: string,
  reason: string
): void {
  const ipHash = hashClientIp(getClientIp(req));
  const masked = kind === "doctor" ? maskEmail(user) : `${user.slice(0, 2)}***`;
  if (loginFailEventLimiter.isLimited(ipHash)) {
    if (!suppressedNoted.has(ipHash)) {
      suppressedNoted.add(ipHash);
      recordEvent({
        type: "auth.login_failed",
        summary: `Muchos intentos fallidos de inicio de sesión desde la misma conexión; no se registran más por 15 min`,
        details: { kind, ipHash: ipHash.slice(0, 12), suppressed: true },
      });
    }
    return;
  }
  suppressedNoted.delete(ipHash);
  loginFailEventLimiter.record(ipHash);
  recordEvent({
    type: "auth.login_failed",
    summary:
      kind === "admin"
        ? `Intento fallido de inicio de sesión de administrador (${masked})`
        : `Intento fallido de inicio de sesión de médico (${masked})`,
    details: { kind, user: masked, reason, ipHash: ipHash.slice(0, 12) },
  });
}

export function resetLoginFailEventsForTests(): void {
  loginFailEventLimiter.reset();
  suppressedNoted.clear();
}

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
    recordEvent({
      type: "error.unhandled",
      summary: "Error inesperado al registrar un médico",
      details: { message: err instanceof Error ? err.message : String(err) },
    });
    res.locals.eventRecorded = true;
    res.status(500).json({ error: "Registration failed", code: "REGISTRATION_FAILED" });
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
    recordLoginFailed(req, "doctor", String(email), cred ? "wrong_password" : "unknown_email");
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
    // The /doctor portal tries admin login first with whatever was typed; an email
    // there is almost always a doctor, whose own login attempt is recorded next.
    if (username === getAdminUsername() || !username.includes("@")) {
      recordLoginFailed(req, "admin", username, "invalid_credentials");
    }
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
