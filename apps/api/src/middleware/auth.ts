import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

export type TokenRole = "doctor" | "admin";

export type AuthPayload = {
  sub: string;
  role: TokenRole;
  email: string;
};

declare global {
  namespace Express {
    interface Request {
      auth?: AuthPayload;
    }
  }
}

import { DEV_JWT_SECRET, isProduction, jwtSecretProblems } from "../config/security";

/** Tokens are always HS256 and carry this issuer; anything else is rejected. */
export const JWT_ALGORITHM = "HS256" as const;
export const JWT_ISSUER = "doctoresrd-api";
/** Default lifetimes (override with JWT_DOCTOR_TTL / JWT_ADMIN_TTL, e.g. "12h"). */
export const DEFAULT_DOCTOR_TOKEN_TTL = "3d";
export const DEFAULT_ADMIN_TOKEN_TTL = "8h";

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
  const env = role === "admin" ? process.env.JWT_ADMIN_TTL : process.env.JWT_DOCTOR_TTL;
  const v = env?.trim();
  if (v && /^\d+[smhd]?$/.test(v)) return v;
  return role === "admin" ? DEFAULT_ADMIN_TOKEN_TTL : DEFAULT_DOCTOR_TOKEN_TTL;
}

export function signToken(payload: AuthPayload, expiresIn?: string | number): string {
  const { sub, role, email } = payload;
  return jwt.sign({ sub, role, email }, getJwtSecret(), {
    algorithm: JWT_ALGORITHM,
    issuer: JWT_ISSUER,
    expiresIn: expiresIn ?? tokenTtl(role),
  } as jwt.SignOptions);
}

export function verifyToken(token: string): AuthPayload {
  const decoded = jwt.verify(token, getJwtSecret(), {
    algorithms: [JWT_ALGORITHM],
    issuer: JWT_ISSUER,
  }) as Partial<AuthPayload> & { purpose?: unknown };
  if (
    !decoded ||
    typeof decoded.sub !== "string" ||
    !decoded.sub ||
    (decoded.role !== "doctor" && decoded.role !== "admin") ||
    decoded.purpose !== undefined
  ) {
    throw new Error("Invalid token payload");
  }
  return { sub: decoded.sub, role: decoded.role, email: String(decoded.email ?? "") };
}

export function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return token || null;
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
