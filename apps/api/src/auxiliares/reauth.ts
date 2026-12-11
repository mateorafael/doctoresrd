/**
 * Auxiliares B3 — owner (professional/facility) re-authentication, valid 5 minutes.
 * Stateless: a short-lived signed token with its own audience, sent back in X-DRD-Reauth.
 */
import type { Request, Response } from "express";
import bcrypt from "bcryptjs";
import { createLimiter, sendRateLimited } from "../services/rateLimit";
import { audit, type ActorSnapshot } from "./audit";
import jwt from "jsonwebtoken";
import { doctorCredentials, verifyPassword } from "../data/authStore";
import { getFacility } from "../data/accountStore";
import { getJwtSecret, JWT_ALGORITHM, JWT_ISSUER } from "../middleware/auth";
import type { Actor } from "./can";

const AUD = "drd-reauth";
/** Owner re-authentication tokens expire after 5 minutes. */
export const OWNER_REAUTH_SECONDS = 300;
/** Token subject for an owner actor ("role:id"). */
const subOf = (a: Actor) => `${a.role}:${a.id}`;

/** Checks the owner's current password (bcrypt). */
export async function ownerPasswordOk(a: Actor, password: unknown): Promise<boolean> {
  if (typeof password !== "string" || !password) return false;
  const hash = a.kind === "doctor" ? doctorCredentials.find((c) => c.doctorId === a.id)?.passwordHash : getFacility(a.id)?.passwordHash;
  if (!hash) return false;
  return verifyPassword(password.slice(0, 256), hash);
}
/** Issues the signed, short-lived reauth token (own audience, cannot be used as a session). */
export function issueOwnerReauth(a: Actor): string {
  return jwt.sign({ sub: subOf(a), typ: "reauth" }, getJwtSecret(), { algorithm: JWT_ALGORITHM, issuer: JWT_ISSUER, audience: AUD, expiresIn: OWNER_REAUTH_SECONDS } as jwt.SignOptions);
}
/** True when the request carries a valid, unexpired X-DRD-Reauth token for this owner. */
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

/**
 * Owner decision (post-B6): signing and approving ALWAYS require the password in that same request.
 * Neither login nor a previous reauth counts. Wrong attempts are rate limited per account (failures only)
 * and audited (no PII, never the password). Returns false after sending the error response.
 */
const confirmLimiter = createLimiter(5, 15 * 60_000, "aux_confirm_pw");
type ConfirmWho = { kind: "owner"; actor: Actor } | { kind: "staff"; userId: string; passwordHash: string | null };
/** Requires the password in the request body right now (signing/approving never reuse an earlier login). */
export async function confirmPasswordNow(req: Request, res: Response, who: ConfirmWho, purpose: "sign" | "approve", log: { chainKey: string; actor: ActorSnapshot }): Promise<boolean> {
  const key = who.kind === "owner" ? `${who.actor.role}:${who.actor.id}` : `staff:${who.userId}`;
  if (confirmLimiter.isLimited(key)) {
    sendRateLimited(res, confirmLimiter.retryAfterSeconds(key), "Demasiados intentos. Intenta más tarde.");
    return false;
  }
  const pw = req.body?.password;
  if (typeof pw !== "string" || !pw) {
    res.status(400).json({ error: purpose === "sign" ? "Confirma tu contraseña para firmar." : "Confirma tu contraseña para aprobar.", code: "PASSWORD_REQUIRED" });
    return false;
  }
  const ok = who.kind === "owner" ? await ownerPasswordOk(who.actor, pw) : !!who.passwordHash && (await bcrypt.compare(pw.slice(0, 200), who.passwordHash));
  if (ok) return true;
  confirmLimiter.record(key);
  await audit.log({ chainKey: log.chainKey, actor: log.actor, action: "reauth.failed", after: { purpose }, req });
  res.status(401).json({ error: "La contraseña no es correcta.", code: "REAUTH_FAILED" });
  return false;
}
