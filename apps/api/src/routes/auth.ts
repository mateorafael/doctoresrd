/**
 * Doctor signup and login, admin login, with rate limits and failed-login events.
 */
import { checkTermsAccepted, stampTerms } from "../services/terms";
import { Router } from "express";
import type { AuthTokenResponse } from "@doctoresrd/shared";
import { checkPasswordPolicy } from "@doctoresrd/shared";
import { saveSignupPlan } from "../azul/signupPlan";
import {
  consumePasswordReset,
  findDoctorCredByEmail,
  getAdminUsername,
  registerDoctorUser,
  validateAdminLogin,
  verifyPassword,
  doctorSessionVersion,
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
import {
  SlidingWindowRateLimiter,
  clientKey,
  createLimiter,
  rateLimitByIp,
  sendRateLimited,
} from "../services/rateLimit";
import { createHash } from "crypto";

/**
 * Brute-force protection (security hardening):
 *  - per IP: at most LOGIN_FAILS_PER_IP failed logins per 15 min (doctor + admin);
 *  - per account: at most LOGIN_FAILS_PER_ACCOUNT failed logins per 15 min, then the
 *    account is temporarily locked (429) until the window passes — whatever the IP.
 * Successful logins don't count. Sign-ups and reset attempts are capped per IP.
 */
const LOGIN_FAILS_PER_IP = 20;
const LOGIN_FAILS_PER_ACCOUNT = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const loginIpFailLimiter = createLimiter(LOGIN_FAILS_PER_IP, LOGIN_WINDOW_MS, "auth.loginIpFailLimiter");
const loginAccountFailLimiter = createLimiter(LOGIN_FAILS_PER_ACCOUNT, LOGIN_WINDOW_MS, "auth.loginAccountFailLimiter");
/** Signup rate limit per IP. */
export const registerLimiter = rateLimitByIp({
  limit: 5,
  windowMs: 60 * 60 * 1000,
  message: "Demasiados registros desde esta conexión. Intenta de nuevo más tarde.",
  name: "auth.registerLimiter",
});
/** Password reset rate limit per IP. */
export const passwordResetLimiter = rateLimitByIp({ limit: 10, windowMs: 60 * 60 * 1000, name: "auth.passwordResetLimiter" });

const LOCKED_MESSAGE =
  "Demasiados intentos fallidos. Por seguridad, espera unos minutos antes de intentar de nuevo.";

/** Login kinds sharing the lockout (EMR phase 1 adds patient / pharmacy / laboratory). */
type LoginKind = "doctor" | "admin" | "patient" | "pharmacy" | "laboratory";

/** Key for counting failed logins per account. */
export function accountKey(kind: LoginKind, user: string): string {
  return createHash("sha256").update(`${kind}:${user.trim().toLowerCase()}`).digest("hex");
}

/** 429 (and true) when this IP or this account is over its failed-login quota. */
export function loginBlocked(req: import("express").Request, res: import("express").Response, acct: string): boolean {
  const ip = clientKey(req);
  const wait = Math.max(
    loginIpFailLimiter.isLimited(ip) ? loginIpFailLimiter.retryAfterSeconds(ip) : 0,
    loginAccountFailLimiter.isLimited(acct) ? loginAccountFailLimiter.retryAfterSeconds(acct) : 0
  );
  if (wait > 0) {
    sendRateLimited(res, wait, LOCKED_MESSAGE);
    return true;
  }
  return false;
}

/** Counts a failed login; repeated failures raise an event. */
export function noteLoginFailure(req: import("express").Request, acct: string): void {
  loginIpFailLimiter.record(clientKey(req));
  loginAccountFailLimiter.record(acct);
}

/**
 * auth.login_failed is rate-aware: at most LOGIN_FAIL_EVENTS_PER_IP events per IP
 * per 15 minutes (a password-guessing bot can't flood the Registro), plus one
 * "more attempts suppressed" note. Never records the password.
 */
export const LOGIN_FAIL_EVENTS_PER_IP = 5;
const loginFailEventLimiter = new SlidingWindowRateLimiter(LOGIN_FAIL_EVENTS_PER_IP, 15 * 60 * 1000);
const suppressedNoted = new Set<string>();

/** Logs a failed login event (never the password). */
export function recordLoginFailed(
  req: import("express").Request,
  kind: LoginKind,
  user: string,
  reason: string
): void {
  const ipHash = hashClientIp(getClientIp(req));
  const masked = kind === "admin" ? `${user.slice(0, 2)}***` : maskEmail(user);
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
        : `Intento fallido de inicio de sesión de ${LOGIN_KIND_ES[kind]} (${masked})`,
    details: { kind, user: masked, reason, ipHash: ipHash.slice(0, 12) },
  });
}

const LOGIN_KIND_ES: Record<LoginKind, string> = {
  doctor: "médico",
  admin: "administrador",
  patient: "paciente",
  pharmacy: "farmacia",
  laboratory: "laboratorio",
};

/** Test hook: clears the failure counters. */
export function resetLoginFailEventsForTests(): void {
  loginFailEventLimiter.reset();
  suppressedNoted.clear();
}

/** Auth routes. */
export const authRouter = Router();

/** Basic email shape with length limits. */
export const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;

/** Doctor signup. */
authRouter.post("/doctor/register", registerLimiter, async (req, res) => {
  const { email, password, name } = req.body ?? {};
  if (!email || !password || !name || typeof email !== "string" || typeof password !== "string" || typeof name !== "string") {
    res.status(400).json({
      error: "email, password, and name are required",
      code: "MISSING_FIELDS",
    });
    return;
  }
  if (email.length > 254 || !EMAIL_RE.test(email.trim())) {
    res.status(400).json({ error: "El correo no es válido.", code: "INVALID_EMAIL" });
    return;
  }
  if (!name.trim() || name.trim().length > 120) {
    res.status(400).json({ error: "Escribe tu nombre completo (máximo 120 caracteres).", code: "INVALID_NAME" });
    return;
  }
  const policy = checkPasswordPolicy(password, email);
  if (!policy.ok) {
    res.status(400).json({ error: policy.message, code: "WEAK_PASSWORD", reason: policy.code });
    return;
  }
  if (!checkTermsAccepted(req.body, res)) return;

  try {
    const profile = await registerDoctorUser({
      email: String(email),
      password: String(password),
      name: String(name),
    });
    stampTerms(findDoctorCredByEmail(profile.email!));
    await saveSignupPlan("doctor", profile.id, req.body?.plan);
    const token = signToken({
      sub: profile.id,
      role: "doctor",
      email: profile.email!,
      sv: doctorSessionVersion(findDoctorCredByEmail(profile.email!)),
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

/** Doctor login. */
authRouter.post("/doctor/login", async (req, res) => {
  const { email, password } = req.body ?? {};
  if (!email || !password) {
    res.status(400).json({
      error: "email and password are required",
      code: "MISSING_FIELDS",
    });
    return;
  }

  const acct = accountKey("doctor", String(email));
  if (loginBlocked(req, res, acct)) return;
  const cred = findDoctorCredByEmail(String(email));
  if (!cred || !(await verifyPassword(String(password).slice(0, 256), cred.passwordHash))) {
    noteLoginFailure(req, acct);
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
    sv: doctorSessionVersion(cred),
  });
  recordDoctorLoginIp(doc.id, getClientIp(req));
  const body: AuthTokenResponse = {
    token,
    doctor: toSummary(doc),
  };
  res.json(body);
});

/** Admin login. */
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

  // The /doctor portal tries admin login first with whatever was typed: an email
  // there is almost always a doctor (whose own login is checked next), so only
  // attempts that look like the admin account count toward the lockout.
  const isAdminName = username.toLowerCase() === getAdminUsername().trim().toLowerCase();
  const looksLikeAdmin = isAdminName || !username.includes("@");
  const acct = accountKey("admin", username);
  if (looksLikeAdmin && loginBlocked(req, res, acct)) return;
  if (!validateAdminLogin(username, password)) {
    if (looksLikeAdmin) noteLoginFailure(req, acct);
    // The /doctor portal tries admin login first with whatever was typed; an email
    // there is almost always a doctor, whose own login attempt is recorded next.
    if (looksLikeAdmin) {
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

/**
 * POST /auth/doctor/password-reset { token, password }
 * Completes the reset link an admin generated (/doctor?resetToken=…). Single use,
 * 1 h expiry, same password policy as sign-up. Rate-limited per IP.
 */
authRouter.post("/doctor/password-reset", passwordResetLimiter, async (req, res) => {
  const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
  const password = req.body?.password;
  if (!token || token.length > 200 || typeof password !== "string") {
    res.status(400).json({ error: "token and password are required", code: "MISSING_FIELDS" });
    return;
  }
  const policy = checkPasswordPolicy(password);
  if (!policy.ok) {
    res.status(400).json({ error: policy.message, code: "WEAK_PASSWORD", reason: policy.code });
    return;
  }
  try {
    const doctorId = await consumePasswordReset(token, password);
    recordEvent({
      type: "auth.password_reset",
      summary: "Un médico restableció su contraseña con un enlace de restablecimiento",
      doctorId,
      details: { doctorId },
    });
    res.json({ ok: true });
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "INVALID_RESET_TOKEN") {
      res.status(400).json({
        error: "El enlace para restablecer la contraseña no es válido o ya expiró. Pide uno nuevo.",
        code,
      });
      return;
    }
    throw err;
  }
});
