import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

/** EMR phase 1: patients, pharmacies and laboratories log in too (doctor auth unchanged). */
export type TokenRole = "doctor" | "admin" | "patient" | "pharmacy" | "laboratory";
export const TOKEN_ROLES: readonly TokenRole[] = ["doctor", "admin", "patient", "pharmacy", "laboratory"] as const;

export function isTokenRole(v: unknown): v is TokenRole {
  return typeof v === "string" && (TOKEN_ROLES as readonly string[]).includes(v);
}

export type AuthPayload = {
  sub: string;
  role: TokenRole;
  email: string;
  /**
   * Session version at sign-in (patients, doctors, pharmacies, labs). A password
   * reset (or a patient recovery) bumps the account's version → older tokens rejected.
   */
  sv?: number;
};

/**
 * Registered by data/accountStore (avoids an import cycle): false when a patient
 * token's session version is older than the account's (sessions revoked).
 */
type SessionCheck = (sub: string, sv: number) => boolean;
const sessionChecks: Partial<Record<TokenRole, SessionCheck>> = {};
export function setPatientSessionCheck(fn: SessionCheck | null): void {
  setSessionCheck("patient", fn);
}
/** Registered by the account stores (avoids import cycles). False = session revoked. */
export function setSessionCheck(role: TokenRole, fn: SessionCheck | null): void {
  if (fn) sessionChecks[role] = fn;
  else delete sessionChecks[role];
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthPayload;
    }
  }
}

import { cookieToken } from "./authCookies";
import { DEV_JWT_SECRET, isProduction, jwtSecretProblems } from "../config/security";

/** Tokens are always HS256 and carry this issuer; anything else is rejected. */
export const JWT_ALGORITHM = "HS256" as const;
export const JWT_ISSUER = "doctoresrd-api";
/** Default lifetimes (override with JWT_DOCTOR_TTL / JWT_ADMIN_TTL, e.g. "12h"). */
export const DEFAULT_DOCTOR_TOKEN_TTL = "3d";
export const DEFAULT_ADMIN_TOKEN_TTL = "8h";
/** Patients (override with JWT_PATIENT_TTL). */
export const DEFAULT_PATIENT_TOKEN_TTL = "3d";
/** Pharmacies / labs see clinical data: shorter sessions (override with JWT_FACILITY_TTL). */
export const DEFAULT_FACILITY_TOKEN_TTL = "12h";

export function getJwtSecret(): string {
  const configured = process.env.JWT_SECRET?.trim();
  if (isProduction()) {
    // Never sign or accept production tokens with a missing/weak secret.
    const problems = jwtSecretProblems(configured);
    if (problems.length) throw new Error(`Insecure JWT configuration: ${problems.join("; ")}`);
    return configured!;
  }
  return configured || DEV_JWT_SECRET;
}

export function tokenTtl(role: TokenRole): string {
  const [env, fallback] =
    role === "admin"
      ? [process.env.JWT_ADMIN_TTL, DEFAULT_ADMIN_TOKEN_TTL]
      : role === "patient"
        ? [process.env.JWT_PATIENT_TTL, DEFAULT_PATIENT_TOKEN_TTL]
        : role === "pharmacy" || role === "laboratory"
          ? [process.env.JWT_FACILITY_TTL, DEFAULT_FACILITY_TOKEN_TTL]
          : [process.env.JWT_DOCTOR_TTL, DEFAULT_DOCTOR_TOKEN_TTL];
  const v = env?.trim();
  if (v && /^\d+[smhd]?$/.test(v)) return v;
  return fallback;
}

export function signToken(payload: AuthPayload, expiresIn?: string | number): string {
  const { sub, role, email, sv } = payload;
  const claims: Record<string, unknown> = { sub, role, email };
  if (role !== "admin" && typeof sv === "number" && sv > 0) claims.sv = sv;
  return jwt.sign(claims, getJwtSecret(), {
    algorithm: JWT_ALGORITHM,
    issuer: JWT_ISSUER,
    expiresIn: expiresIn ?? tokenTtl(role),
  } as jwt.SignOptions);
}

export function verifyToken(token: string): AuthPayload {
  const decoded = jwt.verify(token, getJwtSecret(), {
    algorithms: [JWT_ALGORITHM],
    issuer: JWT_ISSUER,
  }) as Omit<Partial<AuthPayload>, "sv"> & { purpose?: unknown; sv?: unknown };
  if (
    !decoded ||
    typeof decoded.sub !== "string" ||
    !decoded.sub ||
    !isTokenRole(decoded.role) ||
    decoded.purpose !== undefined
  ) {
    throw new Error("Invalid token payload");
  }
  const sv = typeof decoded.sv === "number" && Number.isInteger(decoded.sv) ? decoded.sv : 0;
  const check = sessionChecks[decoded.role];
  if (check && !check(decoded.sub, sv)) {
    throw new Error("Session revoked");
  }
  return { sub: decoded.sub, role: decoded.role, email: String(decoded.email ?? ""), ...(decoded.role !== "admin" ? { sv } : {}) };
}

/** Bearer header first (API clients, transition), else the httpOnly session cookie. */
export function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.startsWith("Bearer ")) {
    const token = header.slice("Bearer ".length).trim();
    if (token) return token;
  }
  return cookieToken(req);
}

export function requireDoctorAuth(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: "Missing Bearer token", code: "UNAUTHORIZED" });
    return;
  }
  try {
    const payload = verifyToken(token);
    if (payload.role !== "doctor") {
      res.status(403).json({ error: "Doctor token required", code: "FORBIDDEN" });
      return;
    }
    req.auth = payload;
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token", code: "UNAUTHORIZED" });
  }
}

export function requireAdminAuth(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const token = extractBearer(req);
  if (!token) {
    res.status(401).json({ error: "Missing Bearer token", code: "UNAUTHORIZED" });
    return;
  }
  try {
    const payload = verifyToken(token);
    if (payload.role !== "admin") {
      res.status(403).json({ error: "Admin token required", code: "FORBIDDEN" });
      return;
    }
    req.auth = payload;
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token", code: "UNAUTHORIZED" });
  }
}

/** Returns doctor auth payload if Bearer is a valid doctor token; otherwise null. */
export function tryGetDoctorAuth(req: Request): AuthPayload | null {
  const token = extractBearer(req);
  if (!token) return null;
  try {
    const payload = verifyToken(token);
    if (payload.role !== "doctor") return null;
    return payload;
  } catch {
    return null;
  }
}

/**
 * Role-based authorization (EMR phase 1): valid Bearer token whose role is one of
 * `roles`, else 401 (no/invalid token) or 403 FORBIDDEN (wrong role).
 */
export function requireRoles(...roles: TokenRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const token = extractBearer(req);
    if (!token) {
      res.status(401).json({ error: "Missing Bearer token", code: "UNAUTHORIZED" });
      return;
    }
    let payload: AuthPayload;
    try {
      payload = verifyToken(token);
    } catch {
      res.status(401).json({ error: "Invalid or expired token", code: "UNAUTHORIZED" });
      return;
    }
    if (!roles.includes(payload.role)) {
      res.status(403).json({ error: "No tienes permiso para esta acción.", code: "FORBIDDEN" });
      return;
    }
    req.auth = payload;
    next();
  };
}

export const requirePatientAuth = requireRoles("patient");
export const requireFacilityAuth = requireRoles("pharmacy", "laboratory");

/** Any valid token's payload (any role), or null. */
export function tryGetAuth(req: Request): AuthPayload | null {
  const token = extractBearer(req);
  if (!token) return null;
  try {
    return verifyToken(token);
  } catch {
    return null;
  }
}
