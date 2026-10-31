/**
 * Auxiliares B3 — owner (professional/facility) re-authentication, valid 5 minutes.
 * Stateless: a short-lived signed token with its own audience, sent back in X-DRD-Reauth.
 */
import type { Request } from "express";
import jwt from "jsonwebtoken";
import { doctorCredentials, verifyPassword } from "../data/authStore";
import { getFacility } from "../data/accountStore";
import { getJwtSecret, JWT_ALGORITHM, JWT_ISSUER } from "../middleware/auth";
import type { Actor } from "./can";

const AUD = "drd-reauth";
export const OWNER_REAUTH_SECONDS = 300;
const subOf = (a: Actor) => `${a.role}:${a.id}`;

export async function ownerPasswordOk(a: Actor, password: unknown): Promise<boolean> {
  if (typeof password !== "string" || !password) return false;
  const hash = a.kind === "doctor" ? doctorCredentials.find((c) => c.doctorId === a.id)?.passwordHash : getFacility(a.id)?.passwordHash;
  if (!hash) return false;
  return verifyPassword(password.slice(0, 256), hash);
}
export function issueOwnerReauth(a: Actor): string {
  return jwt.sign({ sub: subOf(a), typ: "reauth" }, getJwtSecret(), { algorithm: JWT_ALGORITHM, issuer: JWT_ISSUER, audience: AUD, expiresIn: OWNER_REAUTH_SECONDS } as jwt.SignOptions);
}
export function ownerReauthFresh(req: Request, a: Actor): boolean {
  const raw = req.headers["x-drd-reauth"];
  if (typeof raw !== "string" || raw.length > 2000) return false;
  try {
    const p = jwt.verify(raw, getJwtSecret(), { algorithms: [JWT_ALGORITHM], issuer: JWT_ISSUER, audience: AUD }) as Record<string, unknown>;
    return p.typ === "reauth" && p.sub === subOf(a);
  } catch {
    return false;
  }
}
