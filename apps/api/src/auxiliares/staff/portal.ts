/**
 * Auxiliares B2 — staff portal API, mounted at /auxiliares/portal (only with AUXILIARES_ENABLED).
 * Own cookie (drd_staff), own login; professional tokens are never accepted here and staff
 * tokens are never accepted by the professional API (different audience, no role claim).
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { createLimiter, sendRateLimited } from "../../services/rateLimit";
import { getClientIp, hashClientIp } from "../../services/reviewSecurity";
import { maskCedula3, maskEmail } from "../mask";
import { decryptField, encryptField } from "../fieldEncrypt";
import { notify } from "../notifications";
import { currentLegalDocs, LEGAL_DOCS, pendingLegal } from "./legal";
import {
  newId,
  newRecoveryCodes,
  newToken,
  newTotpSecret,
  normalizeRecoveryCode,
  otpauthUri,
  passwordProblem,
  sha256,
  verifyTotp,
} from "./crypto";
import {
  auditStaff,
  checkCedula,
  cleanText,
  clearStaffCookie,
  createStaffSession,
  fullName,
  normEmail,
  ownerExists,
  ownerKeyOf,
  ownerName,
  photoSigOk,
  photoUrl,
  processPhoto,
  requireStaff,
  sendStaffMail,
  staffCsrf,
  TITLES,
  webBase,
} from "./service";
import { getStaffRepository, type MembershipRow, type StaffUserRow, type TokenRow } from "./store";
import { blindIndex } from "../blindIndex";

/** Staff portal API (/auxiliares/portal): activation, login, password, sessions, 2FA, profile. */
export const staffPortalRouter = Router();
staffPortalRouter.use(staffCsrf);

const BCRYPT_ROUNDS = 10;
const DUMMY_HASH = bcrypt.hashSync("dummy-password-for-timing-only", BCRYPT_ROUNDS);
const MIN_MS = 350;
const GENERIC_LOGIN = "Correo o contraseña incorrectos.";
const GENERIC_LINK = "El enlace no es válido o venció, o los datos no coinciden.";
const GENERIC_FORGOT = "Si el correo corresponde a una cuenta, te enviamos un enlace para restablecer la contraseña.";
const RESET_TTL_MS = 60 * 60_000;
const EMAIL_TTL_MS = 24 * 60 * 60_000;
const MAX_TOKEN_ATTEMPTS = 5;

// Lockout: 5 failed logins per account (email) per 15 min, the same for unknown emails (anti-enumeration).
export const loginFailures = createLimiter(5, 15 * 60_000, "aux-staff-login-fail");
const forgotLimiter = createLimiter(3, 60 * 60_000, "aux-staff-forgot");
const tokenIpLimiter = createLimiter(30, 15 * 60_000, "aux-staff-token-ip");

/** Current staff repository. */
const repo = () => getStaffRepository();
/** Wraps an async handler so rejections reach Express' error handler. */
const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch(next);
};
/** Pads a response to a minimum duration so timing doesn't reveal whether an account exists. */
async function padTime(start: number): Promise<void> {
  const left = MIN_MS - (Date.now() - start);
  if (left > 0) await new Promise((r) => setTimeout(r, left + Math.floor(Math.random() * 40)));
}
/** Error response with a Spanish message. */
const bad = (res: Response, error: string, code = "VALIDATION_ERROR", status = 400) => res.status(status).json({ error, code });
/** Hashed client IP (raw IPs are never stored). */
const reqIpHash = (req: Request) => hashClientIp(getClientIp(req));
/** User agent, trimmed to 300 chars. */
const reqUa = (req: Request) => String(req.headers["user-agent"] ?? "").slice(0, 300) || null;

/** The staff user's active memberships (entities they work for). */
async function activeMemberships(u: StaffUserRow): Promise<MembershipRow[]> {
  return (await repo().listMemberships({ staffUserId: u.id })).filter((m) => m.status === "activo" && ownerExists(m.ownerType, m.ownerId));
}
/** Entity choice shown after login when the auxiliar works for several professionals. */
const contextOf = (m: MembershipRow) => ({ membershipId: m.id, ownerType: m.ownerType, ownerName: ownerName(m.ownerType, m.ownerId) });
/** Whether the chosen entity requires two-factor authentication. */
async function requireTotpFor(m: MembershipRow | null): Promise<boolean> {
  if (!m) return false;
  return Boolean((await repo().getSettings(ownerKeyOf(m.ownerType, m.ownerId)))?.requireTotp);
}
/** Display name with title (e.g. "Lcda. Ana Pérez"). */
function display(u: StaffUserRow, m: MembershipRow | null): string {
  const base = `${u.title === "otro" ? "" : `${u.title} `}${fullName(u)}`;
  const on = m ? ownerName(m.ownerType, m.ownerId) : null;
  return on ? `${base}, Auxiliar de ${on}` : base;
}

/** Looks up a live token of the purpose; null = generic failure. */
async function liveToken(raw: unknown, purpose: TokenRow["purpose"]): Promise<TokenRow | null> {
  if (typeof raw !== "string" || raw.length < 20 || raw.length > 100) return null;
  const t = await repo().getTokenByHash(sha256(raw));
  if (!t || t.purpose !== purpose || t.usedAt || t.invalidatedAt || new Date(t.expiresAt).getTime() <= Date.now()) return null;
  return t;
}
/** Per-IP rate limit for login and recovery endpoints; answers 429 when exceeded. */
function ipLimited(req: Request, res: Response): boolean {
  const k = reqIpHash(req) ?? "ip";
  if (tokenIpLimiter.isLimited(k)) {
    sendRateLimited(res, tokenIpLimiter.retryAfterSeconds(k));
    return true;
  }
  tokenIpLimiter.record(k);
  return false;
}

/** Invitation check: token + cédula. Wrong cédula counts an attempt; 5 → token invalidated. */
async function checkInvite(req: Request): Promise<{ t: TokenRow; u: StaffUserRow; m: MembershipRow } | null> {
  const t = await liveToken(req.body?.token, "invite");
  const ced = checkCedula(req.body?.cedula);
  if (!t) return null;
  const u = await repo().getUser(t.staffUserId);
  const m = t.membershipId ? await repo().getMembership(t.membershipId) : null;
  if (!u || !m || m.status !== "invitado" || !ownerExists(m.ownerType, m.ownerId)) return null;
  if (!ced.ok || blindIndex("cedula", ced.digits) !== u.cedulaBidx) {
    const n = t.failedAttempts + 1;
    await repo().updateToken(t.id, { failedAttempts: n, ...(n >= MAX_TOKEN_ATTEMPTS ? { invalidatedAt: new Date() } : {}) });
    await auditStaff(req, u, m, "staff.activation_cedula_mismatch", { after: { attempt: n } });
    return null;
  }
  return { t, u, m };
}

// ---------- activation (spec B2.3, in order: cédula → password → 3 legal docs → profile/photo) ----------
staffPortalRouter.post(
  "/activate/check",
  wrap(async (req, res) => {
    const start = Date.now();
    if (ipLimited(req, res)) return;
    const r = await checkInvite(req);
    await padTime(start);
    if (!r) return bad(res, GENERIC_LINK, "INVALID_LINK");
    res.json({
      ok: true,
      needsPassword: !r.u.passwordHash,
      profile: { title: r.u.title, firstNames: r.u.firstNames, lastNames: r.u.lastNames, profession: r.u.profession, photoUrl: photoUrl(r.u) },
      context: contextOf(r.m),
      legal: currentLegalDocs().map((d) => ({ document: d.document, title: d.title, version: d.version, text: d.text })),
      titles: TITLES,
    });
  })
);

/** Completes an invitation: sets the password and activates the account. */
staffPortalRouter.post(
  "/activate/complete",
  wrap(async (req, res) => {
    const start = Date.now();
    if (ipLimited(req, res)) return;
    const r = await checkInvite(req);
    if (!r) {
      await padTime(start);
      return bad(res, GENERIC_LINK, "INVALID_LINK");
    }
    const { t, u, m } = r;
    const b = req.body ?? {};
    // b) password
    let passwordHash = u.passwordHash;
    if (!u.passwordHash) {
      const p = passwordProblem(b.password, [u.firstNames, u.lastNames, u.email.split("@")[0], decryptField(u.cedulaEnc)]);
      if (p) return bad(res, p, "WEAK_PASSWORD");
      passwordHash = await bcrypt.hash(b.password, BCRYPT_ROUNDS);
    } else if (typeof b.password !== "string" || !(await bcrypt.compare(b.password, u.passwordHash))) {
      await padTime(start);
      return bad(res, "La contraseña no coincide con la de tu cuenta.", "INVALID_PASSWORD");
    }
    // c) three separate acceptances
    const acc = b.accept ?? {};
    if (!LEGAL_DOCS.every((d) => acc[d] === true)) return bad(res, "Debes aceptar por separado los tres documentos.", "LEGAL_REQUIRED");
    // d) profile + photo confirmation
    if (b.profileConfirmed !== true) return bad(res, "Confirma tu perfil y tu foto.", "PROFILE_REQUIRED");
    const patch: Partial<StaffUserRow> = { passwordHash };
    const p = b.profile ?? {};
    if (p.title !== undefined) {
      if (!TITLES.includes(p.title)) return bad(res, "Título inválido.");
      patch.title = p.title;
    }
    for (const [k, max] of [["firstNames", 80], ["lastNames", 80], ["profession", 60]] as const) {
      if (p[k] === undefined) continue;
      const v = cleanText(p[k], max);
      if (!v) return bad(res, "Revisa los datos del perfil.");
      patch[k] = v;
    }
    if (b.photo !== undefined && b.photo !== null) {
      const ph = await processPhoto(b.photo);
      if (!ph.ok) return bad(res, ph.error, "INVALID_PHOTO");
      patch.photoEnc = encryptField(ph.webpBase64);
    }
    const now = new Date();
    // Consume the token first (single use, even under concurrent requests).
    const fresh = await repo().getTokenByHash(t.tokenHash);
    if (!fresh || fresh.usedAt || fresh.invalidatedAt) return bad(res, GENERIC_LINK, "INVALID_LINK");
    await repo().updateToken(t.id, { usedAt: now });
    const newcomer = !u.activatedAt;
    await repo().updateUser(u.id, { ...patch, deactivatedAt: null, ...(newcomer ? { activatedAt: now } : {}) });
    for (const d of currentLegalDocs()) {
      await repo().addAcceptance({ id: newId("la"), staffUserId: u.id, document: d.document, version: d.version, textHash: d.textHash, ipHash: reqIpHash(req), userAgent: reqUa(req), acceptedAt: now });
    }
    await repo().updateMembership(m.id, { status: "activo", activatedAt: now });
    const nu = (await repo().getUser(u.id))!;
    const nm = (await repo().getMembership(m.id))!;
    await auditStaff(req, nu, nm, "staff.cedula_confirmed");
    if (newcomer) await auditStaff(req, nu, nm, "staff.password_set");
    for (const d of currentLegalDocs()) await auditStaff(req, nu, nm, "staff.legal_accepted", { object: `legal:${d.document}`, after: { version: d.version, sha256: d.textHash } });
    await auditStaff(req, nu, nm, "staff.profile_confirmed", { after: { photo: Boolean(nu.photoEnc) } });
    await auditStaff(req, nu, nm, "staff.activated");
    await notify({ recipientType: m.ownerType, recipientId: m.ownerId, type: "auxiliares.staff_activated", payload: { membershipId: m.id }, email: true }).catch(() => null);
    res.json({ ok: true });
  })
);

// ---------- login / context / logout ----------
staffPortalRouter.post(
  "/login",
  wrap(async (req, res) => {
    const start = Date.now();
    const email = normEmail(req.body?.email);
    const key = `e:${sha256(email ?? String(req.body?.email ?? "").slice(0, 254).toLowerCase())}`;
    if (loginFailures.isLimited(key)) {
      await padTime(start);
      return sendRateLimited(res, loginFailures.retryAfterSeconds(key), "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.");
    }
    const u = email ? await repo().getUserByEmail(email) : null;
    const pw = typeof req.body?.password === "string" ? req.body.password.slice(0, 200) : "";
    const okPw = await bcrypt.compare(pw, u?.passwordHash ?? DUMMY_HASH);
    const memberships = u && okPw && u.passwordHash ? await activeMemberships(u) : [];
    if (!u || !okPw || !u.passwordHash || !memberships.length) {
      loginFailures.record(key);
      if (u) for (const m of (await repo().listMemberships({ staffUserId: u.id })).filter((x) => x.status === "activo")) await auditStaff(req, u, m, "staff.login_failed");
      await padTime(start);
      return bad(res, GENERIC_LOGIN, "INVALID_CREDENTIALS", 401);
    }
    if (u.totpSecretEnc && u.totpEnabledAt) {
      const code = req.body?.code;
      if (code === undefined || code === "") {
        await padTime(start);
        return res.json({ needsTotp: true });
      }
      const ok = await checkSecondFactor(u, code);
      if (!ok) {
        loginFailures.record(key);
        for (const m of memberships) await auditStaff(req, u, m, "staff.login_failed", { after: { factor: "totp" } });
        await padTime(start);
        return bad(res, "El código de verificación no es correcto.", "INVALID_TOTP", 401);
      }
    }
    const only = memberships.length === 1 ? memberships[0] : null;
    await repo().updateUser(u.id, { lastLoginAt: new Date() });
    await createStaffSession(req, res, u, only?.id ?? null);
    if (only) {
      await repo().updateMembership(only.id, { lastAccessAt: new Date() });
      await auditStaff(req, u, only, "staff.login");
    }
    await padTime(start);
    res.json({ ok: true, needsContext: !only, contexts: memberships.map(contextOf) });
  })
);

/** TOTP code or a one-time recovery code (consumed). */
export async function checkSecondFactor(u: StaffUserRow, code: unknown): Promise<boolean> {
  if (!u.totpSecretEnc) return false;
  if (typeof code !== "string") return false;
  const step = verifyTotp(decryptField(u.totpSecretEnc), code, Date.now(), u.totpLastStep);
  if (step != null) {
    await repo().updateUser(u.id, { totpLastStep: step });
    return true;
  }
  const h = sha256(normalizeRecoveryCode(code));
  if (normalizeRecoveryCode(code).length === 10 && u.recoveryCodeHashes.includes(h)) {
    await repo().updateUser(u.id, { recoveryCodeHashes: u.recoveryCodeHashes.filter((x) => x !== h) });
    return true;
  }
  return false;
}

/** Choose (or switch) the context. Always rotates the session (new sid, old revoked). */
staffPortalRouter.post(
  "/context",
  requireStaff(),
  wrap(async (req, res) => {
    const { user, session } = req.staff!;
    const id = req.body?.membershipId;
    const m = (await activeMemberships(user)).find((x) => x.id === id);
    if (!m) return bad(res, "Contexto no disponible.", "FORBIDDEN", 403);
    await repo().updateSession(session.id, { revokedAt: new Date(), revokedReason: "context" });
    await createStaffSession(req, res, user, m.id, new Date(session.createdAt));
    await repo().updateMembership(m.id, { lastAccessAt: new Date() });
    await auditStaff(req, user, m, session.membershipId ? "staff.context_switched" : "staff.login");
    res.json({ ok: true, context: contextOf(m) });
  })
);

/** Ends the current staff session. */
staffPortalRouter.post(
  "/logout",
  wrap(async (req, res) => {
    const { loadStaff } = await import("./service");
    const ctx = await loadStaff(req, res).catch(() => null);
    if (ctx) {
      await repo().updateSession(ctx.session.id, { revokedAt: new Date(), revokedReason: "logout" });
      if (ctx.membership) await auditStaff(req, ctx.user, ctx.membership, "staff.logout");
    }
    clearStaffCookie(res);
    res.json({ ok: true });
  })
);

// ---------- password recovery (single-use token, 1 h; same answer always) ----------
staffPortalRouter.post(
  "/password/forgot",
  wrap(async (req, res) => {
    const start = Date.now();
    const email = normEmail(req.body?.email);
    const u = email ? await repo().getUserByEmail(email) : null;
    const k = `e:${sha256(email ?? "")}`;
    if (u && u.passwordHash && !forgotLimiter.isLimited(k)) {
      forgotLimiter.record(k);
      await repo().invalidateTokens(u.id, "reset");
      const raw = newToken();
      await repo().createToken({ id: newId("st"), purpose: "reset", tokenHash: sha256(raw), staffUserId: u.id, membershipId: null, newEmail: null, expiresAt: new Date(Date.now() + RESET_TTL_MS), usedAt: null, invalidatedAt: null, failedAttempts: 0, createdAt: new Date() });
      for (const m of await activeMemberships(u)) await auditStaff(req, u, m, "staff.password_reset_requested");
      void sendStaffMail(u.email, "Restablecer tu contraseña de DoctoresRD (Auxiliares)", ["Recibimos una solicitud para restablecer tu contraseña del portal de auxiliares.", "El enlace vence en 1 hora y solo sirve una vez. Si no lo pediste, ignora este correo."], { url: `${webBase()}/auxiliares/restablecer#t=${raw}`, label: "Restablecer contraseña" }, "aux_password_reset");
    }
    await padTime(start);
    res.json({ ok: true, message: GENERIC_FORGOT });
  })
);

/** Sets a new password with a reset token (all other sessions are closed). */
staffPortalRouter.post(
  "/password/reset",
  wrap(async (req, res) => {
    const start = Date.now();
    if (ipLimited(req, res)) return;
    const t = await liveToken(req.body?.token, "reset");
    const u = t ? await repo().getUser(t.staffUserId) : null;
    if (!t || !u) {
      await padTime(start);
      return bad(res, GENERIC_LINK, "INVALID_LINK");
    }
    const p = passwordProblem(req.body?.password, [u.firstNames, u.lastNames, u.email.split("@")[0], decryptField(u.cedulaEnc)]);
    if (p) return bad(res, p, "WEAK_PASSWORD");
    await repo().updateToken(t.id, { usedAt: new Date() });
    await repo().updateUser(u.id, { passwordHash: await bcrypt.hash(req.body.password, BCRYPT_ROUNDS), sessionVersion: u.sessionVersion + 1 });
    await repo().revokeSessions(u.id, "password");
    for (const m of await activeMemberships(u)) await auditStaff(req, u, m, "staff.password_reset");
    res.json({ ok: true });
  })
);

// ---------- email change: confirmation link to the NEW address; no login needed to confirm ----------
staffPortalRouter.post(
  "/email/confirm",
  wrap(async (req, res) => {
    const start = Date.now();
    if (ipLimited(req, res)) return;
    const t = await liveToken(req.body?.token, "email_change");
    const u = t ? await repo().getUser(t.staffUserId) : null;
    const taken = t?.newEmail ? await repo().getUserByEmail(t.newEmail) : null;
    if (!t || !u || !t.newEmail || (taken && taken.id !== u.id)) {
      await padTime(start);
      return bad(res, GENERIC_LINK, "INVALID_LINK");
    }
    const old = u.email;
    await repo().updateToken(t.id, { usedAt: new Date() });
    await repo().updateUser(u.id, { email: t.newEmail });
    for (const m of await activeMemberships(u)) await auditStaff(req, u, m, "staff.email_changed", { after: { from: maskEmail(old), to: maskEmail(t.newEmail) } });
    void sendStaffMail(old, "Se cambió el correo de tu cuenta de DoctoresRD (Auxiliares)", ["El correo de acceso de tu cuenta de auxiliar se cambió a otro correo.", "Si no fuiste tú, contacta de inmediato a tu supervisor."], undefined, "aux_email_changed");
    res.json({ ok: true });
  })
);

// ---------- photo (signed temporary URL) ----------
staffPortalRouter.get(
  "/photo/:id",
  wrap(async (req, res) => {
    if (!photoSigOk(req.params.id, req.query.exp, req.query.sig)) return res.status(404).end();
    const u = await repo().getUser(req.params.id);
    if (!u?.photoEnc) return res.status(404).end();
    res.setHeader("Content-Type", "image/webp");
    res.setHeader("Cache-Control", "private, max-age=600");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(Buffer.from(decryptField(u.photoEnc), "base64"));
  })
);

// ---------- authenticated area ----------
const authed = Router();
staffPortalRouter.use(requireStaff(), authed);

/** Profile, context and what is still pending (context / legal re-acceptance / 2FA required). */
authed.get(
  "/me",
  wrap(async (req, res) => {
    const { user, membership } = req.staff!;
    const pending = pendingLegal(await repo().listAcceptances(user.id));
    const mustTotp = (await requireTotpFor(membership)) && !user.totpEnabledAt;
    res.json({
      user: {
        id: user.id,
        title: user.title,
        firstNames: user.firstNames,
        lastNames: user.lastNames,
        profession: user.profession,
        email: maskEmail(user.email),
        cedula: maskCedula3(decryptField(user.cedulaEnc)),
        photoUrl: photoUrl(user),
        totpEnabled: Boolean(user.totpEnabledAt),
        recoveryCodesLeft: user.recoveryCodeHashes.length,
      },
      display: display(user, membership),
      context: membership ? contextOf(membership) : null,
      contexts: (await activeMemberships(user)).map(contextOf),
      needsContext: !membership,
      needsLegal: pending.map((d) => ({ document: d.document, title: d.title, version: d.version, text: d.text })),
      needsTotpSetup: mustTotp,
    });
  })
);

/** Records acceptance of the current legal documents (version, hash, time, IP hash). */
authed.post(
  "/legal/accept",
  wrap(async (req, res) => {
    const { user, membership } = req.staff!;
    const pending = pendingLegal(await repo().listAcceptances(user.id));
    const acc = req.body?.accept ?? {};
    if (!pending.every((d) => acc[d.document] === true)) return bad(res, "Debes aceptar por separado cada documento actualizado.", "LEGAL_REQUIRED");
    const now = new Date();
    for (const d of pending) {
      await repo().addAcceptance({ id: newId("la"), staffUserId: user.id, document: d.document, version: d.version, textHash: d.textHash, ipHash: reqIpHash(req), userAgent: reqUa(req), acceptedAt: now });
      for (const m of membership ? [membership] : await activeMemberships(user)) await auditStaff(req, user, m, "staff.legal_accepted", { object: `legal:${d.document}`, after: { version: d.version, sha256: d.textHash } });
    }
    res.json({ ok: true, accepted: pending.map((d) => d.document) });
  })
);

/** Re-authentication with the password (fresh reauthAt). Used for sensitive self-service actions. */
async function reauth(req: Request, res: Response): Promise<boolean> {
  const { user, session } = req.staff!;
  const pw = req.body?.password;
  if (typeof pw !== "string" || !user.passwordHash || !(await bcrypt.compare(pw.slice(0, 200), user.passwordHash))) {
    bad(res, "La contraseña no es correcta.", "REAUTH_FAILED", 401);
    return false;
  }
  await repo().updateSession(session.id, { reauthAt: new Date() });
  return true;
}

/** Changes the password (requires the current one; closes other sessions). */
authed.post(
  "/password/change",
  wrap(async (req, res) => {
    const { user, session, membership } = req.staff!;
    const cur = req.body?.current;
    if (typeof cur !== "string" || !user.passwordHash || !(await bcrypt.compare(cur.slice(0, 200), user.passwordHash))) return bad(res, "La contraseña actual no es correcta.", "REAUTH_FAILED", 401);
    const p = passwordProblem(req.body?.password, [user.firstNames, user.lastNames, user.email.split("@")[0], decryptField(user.cedulaEnc)]);
    if (p) return bad(res, p, "WEAK_PASSWORD");
    const sv = user.sessionVersion + 1;
    await repo().updateUser(user.id, { passwordHash: await bcrypt.hash(req.body.password, BCRYPT_ROUNDS), sessionVersion: sv });
    const closed = await repo().revokeSessions(user.id, "password", session.id);
    await repo().updateSession(session.id, { sessionVersion: sv, reauthAt: new Date() });
    for (const m of membership ? [membership] : await activeMemberships(user)) await auditStaff(req, user, m, "staff.password_changed", { after: { otherSessionsClosed: closed } });
    res.json({ ok: true, otherSessionsClosed: closed });
  })
);

// Everything below needs a context, current legal acceptances and (if required) 2FA set up.
export const ready = Router();
authed.use(
  wrap(async (req, res) => {
    const { user, membership } = req.staff!;
    if (!membership) return bad(res, "Elige con quién vas a trabajar.", "CONTEXT_REQUIRED", 409);
    if (pendingLegal(await repo().listAcceptances(user.id)).length) return bad(res, "Debes aceptar los documentos actualizados.", "LEGAL_REQUIRED", 409);
    const totpPath = req.path.startsWith("/totp/");
    if (!totpPath && (await requireTotpFor(membership)) && !user.totpEnabledAt) return bad(res, "Tu supervisor exige verificación en dos pasos. Actívala para continuar.", "TOTP_REQUIRED", 409);
    (req as Request & { _ready?: boolean })._ready = true;
    ready(req, res, () => res.status(404).json({ error: "No encontrado.", code: "NOT_FOUND" }));
  })
);

/** Lists the staff user's active sessions. */
ready.get(
  "/sessions",
  wrap(async (req, res) => {
    const { user, session } = req.staff!;
    const rows = (await repo().listSessions(user.id)).filter((s) => !s.revokedAt);
    res.json({ items: rows.map((s) => ({ id: s.id, current: s.id === session.id, createdAt: s.createdAt, lastSeenAt: s.lastSeenAt, userAgent: s.userAgent, context: s.membershipId })) });
  })
);
/** Revokes one session. */
ready.post(
  "/sessions/:id/revoke",
  wrap(async (req, res) => {
    const { user, membership } = req.staff!;
    const s = await repo().getSession(req.params.id);
    if (!s || s.staffUserId !== user.id) return res.status(404).json({ error: "No encontrado.", code: "NOT_FOUND" });
    await repo().updateSession(s.id, { revokedAt: new Date(), revokedReason: "revoked" });
    await auditStaff(req, user, membership!, "staff.session_revoked", { object: `session:${s.id}` });
    res.json({ ok: true });
  })
);

/** Starts TOTP setup (requires the password); returns the secret and QR URI. */
ready.post(
  "/totp/setup",
  wrap(async (req, res) => {
    const { user, membership } = req.staff!;
    if (!(await reauth(req, res))) return;
    if (user.totpEnabledAt) return bad(res, "La verificación en dos pasos ya está activa.", "TOTP_ACTIVE", 409);
    const secret = newTotpSecret();
    await repo().updateUser(user.id, { totpSecretEnc: encryptField(secret), totpEnabledAt: null, totpLastStep: null });
    await auditStaff(req, user, membership!, "staff.totp_setup_started");
    res.json({ secret, otpauthUri: otpauthUri(secret, user.email) });
  })
);
/** Confirms TOTP with a code and returns one-time recovery codes. */
ready.post(
  "/totp/enable",
  wrap(async (req, res) => {
    const { user, membership } = req.staff!;
    if (!user.totpSecretEnc || user.totpEnabledAt) return bad(res, "Primero inicia la configuración.", "TOTP_NOT_STARTED", 409);
    const step = verifyTotp(decryptField(user.totpSecretEnc), req.body?.code);
    if (step == null) return bad(res, "El código no es correcto.", "INVALID_TOTP");
    const codes = newRecoveryCodes();
    await repo().updateUser(user.id, { totpEnabledAt: new Date(), totpLastStep: step, recoveryCodeHashes: codes.map((c) => sha256(normalizeRecoveryCode(c))) });
    await auditStaff(req, user, membership!, "staff.totp_enabled");
    res.json({ ok: true, recoveryCodes: codes });
  })
);
/** Disables TOTP (password and a valid code required). */
ready.post(
  "/totp/disable",
  wrap(async (req, res) => {
    const { user, membership } = req.staff!;
    if (await requireTotpFor(membership)) return bad(res, "Tu supervisor exige la verificación en dos pasos.", "TOTP_REQUIRED", 403);
    if (!(await reauth(req, res))) return;
    if (!(await checkSecondFactor(user, req.body?.code))) return bad(res, "El código no es correcto.", "INVALID_TOTP");
    await repo().updateUser(user.id, { totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null, recoveryCodeHashes: [] });
    await auditStaff(req, user, membership!, "staff.totp_disabled");
    res.json({ ok: true });
  })
);

/** Starts an email change: a confirmation link goes to the new address. */
ready.post(
  "/email/change",
  wrap(async (req, res) => {
    const { user, membership } = req.staff!;
    if (!(await reauth(req, res))) return;
    const e = normEmail(req.body?.newEmail);
    if (!e) return bad(res, "Correo inválido.");
    const recent = await repo().countTokensSince(user.id, "email_change", new Date(Date.now() - 3_600_000));
    if (recent >= 3) return bad(res, "Demasiadas solicitudes. Inténtalo más tarde.", "RATE_LIMITED", 429);
    await repo().invalidateTokens(user.id, "email_change");
    const taken = await repo().getUserByEmail(e);
    const raw = newToken();
    await repo().createToken({ id: newId("st"), purpose: "email_change", tokenHash: sha256(raw), staffUserId: user.id, membershipId: null, newEmail: e, expiresAt: new Date(Date.now() + EMAIL_TTL_MS), usedAt: null, invalidatedAt: null, failedAttempts: 0, createdAt: new Date() });
    await auditStaff(req, user, membership!, "staff.email_change_requested", { after: { to: maskEmail(e) } });
    // Anti-enumeration: same answer when the address belongs to someone else (no email sent then).
    if (!taken) void sendStaffMail(e, "Confirma tu nuevo correo en DoctoresRD (Auxiliares)", ["Confirma que este será tu nuevo correo de acceso al portal de auxiliares.", "El enlace vence en 24 horas y solo sirve una vez."], { url: `${webBase()}/auxiliares/confirmar-correo#t=${raw}`, label: "Confirmar correo" }, "aux_email_change");
    void sendStaffMail(user.email, "Solicitud de cambio de correo en DoctoresRD (Auxiliares)", [`Se pidió cambiar el correo de tu cuenta a ${maskEmail(e)}.`, "Si no fuiste tú, cambia tu contraseña y avisa a tu supervisor."], undefined, "aux_email_change_notice");
    res.json({ ok: true, message: "Te enviamos un enlace de confirmación al nuevo correo." });
  })
);

/** Uploads the profile photo (re-encoded to WebP, metadata stripped). */
ready.put(
  "/photo",
  wrap(async (req, res) => {
    const { user, membership } = req.staff!;
    const ph = await processPhoto(req.body?.photo);
    if (!ph.ok) return bad(res, ph.error, "INVALID_PHOTO");
    await repo().updateUser(user.id, { photoEnc: encryptField(ph.webpBase64) });
    await auditStaff(req, user, membership!, "staff.photo_changed");
    res.json({ ok: true, photoUrl: photoUrl({ id: user.id, photoEnc: "x" }) });
  })
);
