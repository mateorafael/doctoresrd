/** Auxiliares B2 — shared staff helpers: owners, snapshots, cookies, sessions, photos, email. */
import { createHmac } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import sharp from "sharp";
import { cedulaCheckDigitOk, normalizeCedula } from "@doctoresrd/shared";
import { getFacility } from "../../data/accountStore";
import { getDoctor } from "../../data/fake";
import { getJwtSecret, JWT_ALGORITHM, JWT_ISSUER } from "../../middleware/auth";
import { parseCookies } from "../../middleware/authCookies";
import { isProduction } from "../../config/security";
import { getClientIp, hashClientIp } from "../../services/reviewSecurity";
import { escapeHtml, sendMail } from "../../services/mail";
import { moduleLogger } from "../../observability/logger";
import { audit, buildActorSnapshot, type ActorSnapshot } from "../audit";
import { auxiliariesMailFrom } from "../notifications";
import { decryptField } from "../fieldEncrypt";
import { maskEmail } from "../mask";
import { sessionExpired, staffSessionPolicy } from "../security";
import { newId } from "./crypto";
import { getStaffRepository, type MembershipRow, type OwnerType, type SessionRow, type StaffUserRow } from "./store";

const log = moduleLogger("auxiliares.staff");

const STAFF_COOKIE = "drd_staff";
const STAFF_AUDIENCE = "drd-staff";
/** Professional titles an auxiliar can choose. */
export const TITLES = ["Lic.", "Lcda.", "Dr.", "Dra.", "Téc.", "Sr.", "Sra.", "otro"] as const;
/** Configurable list (AUX_PROFESSIONS, comma separated) plus "otro" (free text, max 60). */
export function professions(env = process.env): string[] {
  const raw = (env.AUX_PROFESSIONS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return raw.length ? raw : ["Secretaria", "Recepcionista", "Facturador", "Contable", "Despachador", "Asistente"];
}

// ---------- owners ----------
export function ownerKeyOf(t: string, id: string): string {
  return `${t}:${id}`;
}
/** Audit chain of an owner (B1: doctor:<id> / facility:<id>). */
export function chainKeyOf(t: OwnerType | string, id: string): string {
  return t === "doctor" ? `doctor:${id}` : `facility:${id}`;
}
/** Name of the doctor/pharmacy/lab that owns a team (null if unknown). */
export function ownerName(t: string, id: string): string | null {
  if (t === "doctor") return getDoctor(id)?.name ?? null;
  const f = getFacility(id);
  return f && f.kind === t ? f.name : null;
}
/** True when the owner entity exists. */
export function ownerExists(t: string, id: string): boolean {
  return ownerName(t, id) !== null;
}

/** "First names + last names" of a staff user. */
export function fullName(u: Pick<StaffUserRow, "firstNames" | "lastNames">): string {
  return `${u.firstNames} ${u.lastNames}`.trim();
}
/** Audit snapshot of a staff user in an entity (name, title, role). */
export function staffSnapshot(u: StaffUserRow, m: MembershipRow | null): ActorSnapshot {
  let cedula: string | null = null;
  try {
    cedula = decryptField(u.cedulaEnc);
  } catch {
    cedula = null;
  }
  return buildActorSnapshot({
    userId: u.id,
    membershipId: m?.id ?? null,
    role: m?.kind === "firmante" ? "signer" : "staff",
    title: u.title,
    name: fullName(u),
    profession: u.profession,
    cedula,
    ownerType: m?.ownerType ?? null,
    ownerId: m?.ownerId ?? null,
    ownerName: m ? ownerName(m.ownerType, m.ownerId) : null,
  });
}
/** Log one staff event in the chain of the membership's owner (and nowhere else). */
export async function auditStaff(req: Request | undefined, u: StaffUserRow, m: MembershipRow, action: string, extra: { object?: string; after?: unknown } = {}) {
  await audit.log({ chainKey: chainKeyOf(m.ownerType, m.ownerId), actor: staffSnapshot(u, m), action, object: extra.object ?? `membership:${m.id}`, after: extra.after, req });
}

// ---------- validation ----------
type CedulaCheck = { ok: true; digits: string } | { ok: false; error: string };
/** 11 digits + the existing check-digit function (decision 13; official algorithm not confirmed). */
export function checkCedula(raw: unknown): CedulaCheck {
  const d = normalizeCedula(raw);
  if (!d || d.length !== 11) return { ok: false, error: "La cédula debe tener 11 dígitos." };
  if (!cedulaCheckDigitOk(d)) return { ok: false, error: "La cédula no es válida (dígito verificador)." };
  return { ok: true, digits: d };
}
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
/** Normalized email (trimmed, lowercase) or null when invalid. */
export function normEmail(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const e = v.trim().toLowerCase();
  return e.length <= 254 && EMAIL.test(e) ? e : null;
}
/** Re-exported so existing Auxiliares imports keep working; the implementation lives in services/sanitize. */
export { cleanText } from "../../services/sanitize";

// ---------- staff JWT + cookie (decision 7: own cookie, no Bearer) ----------
function signStaffToken(s: Pick<SessionRow, "id" | "staffUserId">): string {
  return jwt.sign({ sub: s.staffUserId, sid: s.id, typ: "staff" }, getJwtSecret(), {
    algorithm: JWT_ALGORITHM,
    issuer: JWT_ISSUER,
    audience: STAFF_AUDIENCE,
    expiresIn: Math.ceil(staffSessionPolicy().absoluteMs / 1000),
  } as jwt.SignOptions);
}
/** Options of the staff session cookie (httpOnly, Secure in production, SameSite). */
function cookieOpts() {
  const d = process.env.AUTH_COOKIE_DOMAIN?.trim();
  return { httpOnly: true, secure: isProduction(), sameSite: "lax" as const, path: "/", ...(d ? { domain: d } : {}) };
}
/** Sets the staff session cookie. */
function setStaffCookie(res: Response, token: string): void {
  res.cookie(STAFF_COOKIE, token, { ...cookieOpts(), maxAge: staffSessionPolicy().absoluteMs });
}
/** Clears the staff session cookie. */
export function clearStaffCookie(res: Response): void {
  res.clearCookie(STAFF_COOKIE, cookieOpts());
}

/** Creates a staff session row and sets its cookie. */
export async function createStaffSession(req: Request, res: Response, u: StaffUserRow, membershipId: string | null, keepCreatedAt?: Date): Promise<SessionRow> {
  const now = new Date();
  const s: SessionRow = {
    id: newId("ss"),
    staffUserId: u.id,
    membershipId,
    sessionVersion: u.sessionVersion,
    reauthAt: now,
    ipHash: hashClientIp(getClientIp(req)),
    userAgent: String(req.headers["user-agent"] ?? "").slice(0, 300) || null,
    createdAt: keepCreatedAt ?? now,
    lastSeenAt: now,
    revokedAt: null,
    revokedReason: null,
  };
  await getStaffRepository().createSession(s);
  setStaffCookie(res, signStaffToken(s));
  return s;
}

type StaffContext = { user: StaffUserRow; session: SessionRow; membership: MembershipRow | null };
declare global {
  namespace Express {
    interface Request {
      staff?: StaffContext;
    }
  }
}

/** 401 telling the auxiliar to log in again. */
const unauthorized = (res: Response) => res.status(401).json({ error: "Tu sesión terminó. Vuelve a iniciar sesión.", code: "UNAUTHORIZED" });

/** Loads the staff session from the drd_staff cookie ONLY. Professional tokens never pass here. */
export async function loadStaff(req: Request, res: Response): Promise<StaffContext | null> {
  const raw = parseCookies(req.headers.cookie)[STAFF_COOKIE];
  if (!raw) return null;
  let sid: string, sub: string;
  try {
    const p = jwt.verify(raw, getJwtSecret(), { algorithms: [JWT_ALGORITHM], issuer: JWT_ISSUER, audience: STAFF_AUDIENCE }) as Record<string, unknown>;
    if (p.typ !== "staff" || typeof p.sid !== "string" || typeof p.sub !== "string") return null;
    sid = p.sid;
    sub = p.sub;
  } catch {
    return null;
  }
  const repo = getStaffRepository();
  const s = await repo.getSession(sid);
  if (!s || s.staffUserId !== sub || s.revokedAt) return null;
  const u = await repo.getUser(sub);
  if (!u || u.sessionVersion !== s.sessionVersion) return null;
  const now = new Date();
  const exp = sessionExpired(s, now);
  if (exp) {
    await repo.updateSession(s.id, { revokedAt: now, revokedReason: exp });
    clearStaffCookie(res);
    return null;
  }
  let m: MembershipRow | null = null;
  if (s.membershipId) {
    m = await repo.getMembership(s.membershipId);
    if (!m || m.staffUserId !== u.id || m.status !== "activo" || !ownerExists(m.ownerType, m.ownerId)) {
      await repo.updateSession(s.id, { revokedAt: now, revokedReason: "revoked" });
      return null;
    }
  }
  if (now.getTime() - new Date(s.lastSeenAt).getTime() > 30_000) {
    await repo.updateSession(s.id, { lastSeenAt: now });
    if (m) await repo.updateMembership(m.id, { lastAccessAt: now });
  }
  return { user: u, session: s, membership: m };
}

/** CSRF for the staff cookie: every state-changing request must carry X-DRD-CSRF: 1 (sent by the SPA). */
export function staffCsrf(req: Request, res: Response, next: NextFunction): void {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method) || req.headers["x-drd-csrf"] === "1") return next();
  res.status(403).json({ error: "Solicitud rechazada (CSRF).", code: "CSRF_REJECTED" });
}

/** Middleware: requires a valid, unexpired staff session (req.staff is set). */
export function requireStaff() {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ctx = await loadStaff(req, res);
      if (!ctx) return void unauthorized(res);
      req.staff = ctx;
      next();
    } catch (e) {
      next(e);
    }
  };
}

// ---------- photo (decision 11: encrypted in Postgres; jpg/png/webp ≤ 5 MB, EXIF stripped, ≤ 512 px) ----------
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
/** Validates and re-encodes an uploaded photo to WebP. */
export async function processPhoto(dataUrl: unknown): Promise<{ ok: true; webpBase64: string } | { ok: false; error: string }> {
  if (typeof dataUrl !== "string") return { ok: false, error: "Foto inválida." };
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return { ok: false, error: "La foto debe ser JPG, PNG o WebP." };
  const buf = Buffer.from(m[2], "base64");
  if (buf.length > PHOTO_MAX_BYTES) return { ok: false, error: "La foto no puede pasar de 5 MB." };
  const magicOk =
    (buf[0] === 0xff && buf[1] === 0xd8) ||
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ||
    (buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP");
  if (!magicOk) return { ok: false, error: "La foto debe ser JPG, PNG o WebP." };
  try {
    // sharp drops EXIF/XMP/ICC unless withMetadata() is called; rotate() applies the orientation first.
    const out = await sharp(buf, { failOn: "error", limitInputPixels: 40_000_000 })
      .rotate()
      .resize({ width: 512, height: 512, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
    return { ok: true, webpBase64: out.toString("base64") };
  } catch {
    return { ok: false, error: "No se pudo leer la foto." };
  }
}
const PHOTO_TTL_MS = 10 * 60_000;
/** HMAC signature of a photo URL (expiring), so staff photos are not public. */
function photoSig(userId: string, exp: number): string {
  return createHmac("sha256", getJwtSecret()).update(`staff-photo\u0000${userId}\u0000${exp}`).digest("base64url");
}
/** Signed, temporary (10 min) private URL; null when there is no photo. */
export function photoUrl(u: Pick<StaffUserRow, "id" | "photoEnc">, now = Date.now()): string | null {
  if (!u.photoEnc) return null;
  const exp = now + PHOTO_TTL_MS;
  return `/auxiliares/portal/photo/${encodeURIComponent(u.id)}?exp=${exp}&sig=${photoSig(u.id, exp)}`;
}
/** Checks a signed photo URL (constant time, not expired). */
export function photoSigOk(userId: string, exp: unknown, sig: unknown, now = Date.now()): boolean {
  const e = Number(exp);
  if (!Number.isFinite(e) || e < now || e > now + PHOTO_TTL_MS + 1000 || typeof sig !== "string") return false;
  const want = photoSig(userId, e);
  return want.length === sig.length && createHmac("sha256", "x").update(want).digest("hex") === createHmac("sha256", "x").update(sig).digest("hex");
}

// ---------- email (decision 14: no-responder@doctoresrd.com) ----------
export function webBase(): string {
  return process.env.FRONTEND_URL?.split(",")[0]?.trim().replace(/\/+$/, "") || "http://localhost:5173";
}
/** Sends a plain transactional email to a staff user, with an optional button link. */
export async function sendStaffMail(to: string, subject: string, lines: string[], link?: { url: string; label: string }, tag = "auxiliares"): Promise<void> {
  const text = [...lines, ...(link ? ["", link.url] : []), "", "DoctoresRD"].join("\n");
  const html =
    lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("") +
    (link ? `<p><a href="${escapeHtml(link.url)}" style="display:inline-block;background:#0f766e;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">${escapeHtml(link.label)}</a></p>` : "") +
    "<p>DoctoresRD</p>";
  const r = await sendMail({ to, subject, text, html, from: auxiliariesMailFrom(), tag });
  if (!r.sent) log.warn({ to: maskEmail(to), tag, reason: r.reason }, "auxiliares.mail_not_sent");
}
