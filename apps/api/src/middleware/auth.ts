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

const DEFAULT_SECRET = "dev-only-change-me-doctoresrd";

export function getJwtSecret(): string {
  return process.env.JWT_SECRET?.trim() || DEFAULT_SECRET;
}

export function signToken(payload: AuthPayload, expiresIn: string | number = "7d"): string {
  return jwt.sign(payload, getJwtSecret(), { expiresIn } as jwt.SignOptions);
}

export function verifyToken(token: string): AuthPayload {
  const decoded = jwt.verify(token, getJwtSecret()) as AuthPayload;
  if (!decoded?.sub || !decoded?.role) {
    throw new Error("Invalid token payload");
  }
  return decoded;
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
