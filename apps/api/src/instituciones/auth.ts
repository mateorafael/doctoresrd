/**
 * Sesión de institución: cookie propia `drd_inst` (JWT con solo `sid`, la fila en inst_sessions decide)
 * + cabecera CSRF `x-drd-csrf: 1` (mismo patrón que el portal de Auxiliares). Nunca Bearer.
 */
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import type { InstInstitution, InstUser } from "@prisma/client";
import { getJwtSecret, JWT_ALGORITHM, JWT_ISSUER } from "../middleware/auth";
import { parseCookies } from "../middleware/authCookies";
import { isProduction } from "../config/security";
import { staffSessionPolicy } from "../auxiliares/security";
import { newId } from "../auxiliares/staff/crypto";
import { OWNER_REAUTH_SECONDS } from "../auxiliares/reauth";
import { buildActorSnapshot, type ActorSnapshot } from "../auxiliares/audit";
import { instDb } from "./db";
import { instChainKey, type InstActor } from "./permissions";

const INST_COOKIE = "drd_inst";
const AUD = "drd-inst";
type InstContext = { user: InstUser; institution: InstInstitution; sessionId: string; reauthAt: Date | null; actor: InstActor; snapshot: ActorSnapshot; chainKey: string };
declare global {
  namespace Express {
    interface Request {
      inst?: InstContext;
    }
  }
}
/** Session cookie options for institution users. */
function cookieOpts() {
  const d = process.env.AUTH_COOKIE_DOMAIN?.trim();
  return { httpOnly: true, secure: isProduction(), sameSite: "lax" as const, path: "/", ...(d ? { domain: d } : {}) };
}
/** Creates a session and sets the cookie. */
export async function startSession(res: Response, u: InstUser): Promise<void> {
  const id = newId("is");
  await instDb().instSession.create({ data: { id, userId: u.id, sessionVersion: u.sessionVersion } });
  const tok = jwt.sign({ sub: u.id, sid: id, typ: "inst" }, getJwtSecret(), { algorithm: JWT_ALGORITHM, issuer: JWT_ISSUER, audience: AUD, expiresIn: Math.ceil(staffSessionPolicy().absoluteMs / 1000) } as jwt.SignOptions);
  res.cookie(INST_COOKIE, tok, { ...cookieOpts(), maxAge: staffSessionPolicy().absoluteMs });
}
/** Clears the institution session cookie. */
export function clearInstCookie(res: Response): void {
  res.clearCookie(INST_COOKIE, cookieOpts());
}
/** Name and role of a user, frozen into audit records. */
export function snapshotOf(u: InstUser): ActorSnapshot {
  // Solo IDs/rol en la bitácora (regla de Compliance para este módulo).
  return buildActorSnapshot({ userId: u.id, role: `institution_${u.role}`, name: u.id, ownerType: "institution", ownerId: u.institutionId });
}
/** Loads the institution user and institution from the session cookie. */
async function loadInst(req: Request): Promise<InstContext | null> {
  const raw = parseCookies(req.headers.cookie)[INST_COOKIE];
  if (!raw) return null;
  let sid: string, sub: string;
  try {
    const p = jwt.verify(raw, getJwtSecret(), { algorithms: [JWT_ALGORITHM], issuer: JWT_ISSUER, audience: AUD }) as Record<string, unknown>;
    if (p.typ !== "inst" || typeof p.sid !== "string" || typeof p.sub !== "string") return null;
    sid = p.sid;
    sub = p.sub;
  } catch {
    return null;
  }
  const db = instDb();
  const s = await db.instSession.findUnique({ where: { id: sid } });
  if (!s || s.revokedAt || s.userId !== sub) return null;
  const pol = staffSessionPolicy();
  const now = Date.now();
  if (now - s.lastSeenAt.getTime() > pol.idleMs || now - s.createdAt.getTime() > pol.absoluteMs) {
    await db.instSession.update({ where: { id: sid }, data: { revokedAt: new Date() } });
    return null;
  }
  const user = await db.instUser.findUnique({ where: { id: sub }, include: { institution: true } });
  if (!user || user.status !== "activo" || user.sessionVersion !== s.sessionVersion) return null;
  if (user.institution.status === "rechazada" || user.institution.status === "suspendida") return null;
  if (now - s.lastSeenAt.getTime() > 60_000) await db.instSession.update({ where: { id: sid }, data: { lastSeenAt: new Date() } });
  const { institution, ...u } = user;
  const actor: InstActor = { kind: "institution", id: u.id, institutionId: u.institutionId, role: u.role as InstActor["role"], permissions: u.permissions, approved: institution.status === "aprobada" };
  return { user: u as InstUser, institution, sessionId: sid, reauthAt: s.reauthAt, actor, snapshot: snapshotOf(u as InstUser), chainKey: instChainKey(u.institutionId) };
}
/** CSRF check for institution requests. */
export function instCsrf(req: Request, res: Response, next: NextFunction): void {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method) || req.headers["x-drd-csrf"] === "1") return next();
  res.status(403).json({ error: "Solicitud rechazada (CSRF).", code: "CSRF_REJECTED" });
}
/** Middleware: requires an active institution session. */
export function requireInst() {
  return (req: Request, res: Response, next: NextFunction) => {
    loadInst(req)
      .then((c) => {
        if (!c) return void res.status(401).json({ error: "Tu sesión terminó. Vuelve a iniciar sesión.", code: "UNAUTHORIZED" });
        req.inst = c;
        next();
      })
      .catch(next);
  };
}
/** Contraseña re-confirmada en los últimos 5 minutos (acciones sensibles). */
export function reauthFresh(c: InstContext): boolean {
  return !!c.reauthAt && Date.now() - c.reauthAt.getTime() <= OWNER_REAUTH_SECONDS * 1000;
}
/** Checks the password again before sensitive actions. */
export async function reauth(c: InstContext, password: unknown): Promise<boolean> {
  if (typeof password !== "string" || !c.user.passwordHash) return false;
  if (!(await bcrypt.compare(password.slice(0, 256), c.user.passwordHash))) return false;
  await instDb().instSession.update({ where: { id: c.sessionId }, data: { reauthAt: new Date() } });
  return true;
}
