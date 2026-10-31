/**
 * Auxiliares B2 — owner (supervisor) side: invite, resend, revoke, list team & sessions, settings.
 * Mounted inside auxiliaresRouter (professional cookie, owners only). Every route checks
 * can(actor, "staff.manage", own chain) and that the membership belongs to the actor's entity.
 */
import { TEMPLATES } from "../permissions/registry";
import { applyTemplate } from "../permissions/service";
import { Router, type NextFunction, type Request, type Response } from "express";
import { audit } from "../audit";
import { blindIndex } from "../blindIndex";
import { actorFromAuth, can, ownChainKey, type Actor } from "../can";
import { encryptField } from "../fieldEncrypt";
import { maskCedula3, maskEmail } from "../mask";
import { decryptField } from "../fieldEncrypt";
import { newId, newToken, sha256 } from "./crypto";
import { checkCedula, cleanText, fullName, normEmail, ownerKeyOf, ownerName, photoUrl, processPhoto, sendStaffMail, TITLES, webBase, professions } from "./service";
import { getStaffRepository, type MembershipRow, type OwnerType, type StaffUserRow } from "./store";

export const teamRouter = Router();
const INVITE_TTL_MS = 72 * 3_600_000;
const repo = () => getStaffRepository();
const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch(next);
};
const bad = (res: Response, error: string, code = "VALIDATION_ERROR", status = 400) => res.status(status).json({ error, code });
const ID = /^[A-Za-z0-9_-]{1,80}$/;

type Owner = { actor: Actor; ownerType: OwnerType; ownerId: string; chainKey: string };
async function ownerOf(req: Request, res: Response): Promise<Owner | null> {
  const actor = actorFromAuth(req.auth);
  const chainKey = actor ? ownChainKey(actor) : "";
  if (!actor || !(await can(actor, "staff.manage", { chainKey }))) {
    res.status(403).json({ error: "No tienes permiso para esta acción.", code: "FORBIDDEN" });
    return null;
  }
  return { actor, ownerType: (actor.kind === "doctor" ? "doctor" : actor.role) as OwnerType, ownerId: actor.id, chainKey };
}
/** Membership of THIS owner, or 404 (never reveals other entities' memberships). */
async function ownMembership(o: Owner, id: string, res: Response): Promise<MembershipRow | null> {
  const m = ID.test(id) ? await repo().getMembership(id) : null;
  if (!m || m.ownerType !== o.ownerType || m.ownerId !== o.ownerId) {
    res.status(404).json({ error: "No encontrado.", code: "NOT_FOUND" });
    return null;
  }
  return m;
}
async function ownerAudit(req: Request, o: Owner, action: string, object: string, after?: unknown) {
  const { snapshotFor } = await import("../routes");
  await audit.log({ chainKey: o.chainKey, actor: snapshotFor(o.actor), action, object, after, req });
}
async function sendInvite(o: Owner, m: MembershipRow): Promise<void> {
  const u = (await repo().getUser(m.staffUserId))!;
  await repo().invalidateTokens(u.id, "invite", m.id);
  const raw = newToken();
  await repo().createToken({ id: newId("st"), purpose: "invite", tokenHash: sha256(raw), staffUserId: u.id, membershipId: m.id, newEmail: null, expiresAt: new Date(Date.now() + INVITE_TTL_MS), usedAt: null, invalidatedAt: null, failedAttempts: 0, createdAt: new Date() });
  const who = ownerName(o.ownerType, o.ownerId) ?? "Una entidad de DoctoresRD";
  void sendStaffMail(u.email, `${who} te invitó como auxiliar en DoctoresRD`, [`${who} te invitó a su equipo de auxiliares en DoctoresRD.`, "Para activar tu acceso confirma tu cédula, crea tu contraseña y acepta los documentos. El enlace vence en 72 horas y solo sirve una vez."], { url: `${webBase()}/auxiliares/activar#t=${raw}`, label: "Activar mi acceso" }, "aux_staff_invite");
}

teamRouter.get(
  "/staff/options",
  wrap(async (req, res) => {
    if (!(await ownerOf(req, res))) return;
    res.json({ titles: TITLES, professions: professions() });
  })
);

teamRouter.get(
  "/staff",
  wrap(async (req, res) => {
    const o = await ownerOf(req, res);
    if (!o) return;
    const items = [];
    for (const m of await repo().listMemberships({ ownerType: o.ownerType, ownerId: o.ownerId })) {
      const u = await repo().getUser(m.staffUserId);
      if (!u) continue;
      items.push({
        membershipId: m.id,
        status: m.status,
        kind: m.kind,
        template: m.template,
        title: u.title,
        name: fullName(u),
        profession: u.profession,
        email: maskEmail(u.email),
        cedula: maskCedula3(decryptField(u.cedulaEnc)),
        photoUrl: photoUrl(u),
        totpEnabled: Boolean(u.totpEnabledAt),
        invitedAt: m.invitedAt,
        activatedAt: m.activatedAt,
        revokedAt: m.revokedAt,
        lastAccessAt: m.lastAccessAt,
      });
    }
    res.json({ items });
  })
);

/** Invite. Always the same 202 (no hint whether the cédula/email already had an account). */
teamRouter.post(
  "/staff",
  wrap(async (req, res) => {
    const o = await ownerOf(req, res);
    if (!o) return;
    const b = req.body ?? {};
    const ced = checkCedula(b.cedula);
    if (!ced.ok) return bad(res, ced.error);
    const email = normEmail(b.email);
    if (!email) return bad(res, "Correo inválido.");
    if (!TITLES.includes(b.title)) return bad(res, "Título inválido.");
    const firstNames = cleanText(b.firstNames, 80);
    const lastNames = cleanText(b.lastNames, 80);
    const profession = b.profession === undefined || b.profession === "" ? null : cleanText(b.profession, 60);
    if (!firstNames || !lastNames || (b.profession && !profession)) return bad(res, "Revisa nombres, apellidos y profesión.");
    let photoEnc: string | null = null;
    if (b.photo) {
      const ph = await processPhoto(b.photo);
      if (!ph.ok) return bad(res, ph.error, "INVALID_PHOTO");
      photoEnc = encryptField(ph.webpBase64);
    }
    const accepted = () => res.status(202).json({ ok: true, message: "Si los datos son correctos, la persona recibirá un correo de invitación." });
    const bidx = blindIndex("cedula", ced.digits);
    let u: StaffUserRow | null = await repo().getUserByBidx(bidx);
    const now = new Date();
    if (!u) {
      if (await repo().getUserByEmail(email)) return accepted(); // email belongs to another cédula: nothing is sent
      u = {
        id: newId("stf"), title: b.title, firstNames, lastNames, cedulaEnc: encryptField(ced.digits), cedulaBidx: bidx, email, profession,
        passwordHash: null, sessionVersion: 1, totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null, recoveryCodeHashes: [], photoEnc,
        activatedAt: null, lastLoginAt: null, createdAt: now,
      };
      await repo().createUser(u);
    }
    const user: StaffUserRow = u;
    // Existing person (same cédula): their profile is NOT changed by a second entity; a new membership is attached.
    let m = (await repo().listMemberships({ staffUserId: user.id, ownerType: o.ownerType, ownerId: o.ownerId }))[0];
    if (m?.status === "activo") return accepted();
    if (!m) {
      m = { id: newId("mbr"), staffUserId: user.id, ownerType: o.ownerType, ownerId: o.ownerId, kind: "auxiliar", status: "invitado", professionalIds: [], template: "sin_permisos", invitedById: o.ownerId, invitedAt: now, activatedAt: null, revokedAt: null, lastAccessAt: null };
      await repo().createMembership(m);
    } else {
      await repo().updateMembership(m.id, { status: "invitado", invitedAt: now, invitedById: o.ownerId, revokedAt: null });
    }
    await sendInvite(o, m);
    await ownerAudit(req, o, "staff.invited", `membership:${m.id}`, { staffUserId: user.id });
    // B3: optional starting template (normal permissions only; editable afterwards).
    if (typeof b.template === "string" && b.template !== "sin_permisos" && TEMPLATES[b.template]) {
      const { snapshotFor } = await import("../routes");
      await applyTemplate({ type: "owner", ownerType: o.ownerType, ownerId: o.ownerId, snapshot: snapshotFor(o.actor), reauthFresh: false }, m.id, b.template, req);
    }
    return accepted();
  })
);

teamRouter.post(
  "/staff/:id/resend",
  wrap(async (req, res) => {
    const o = await ownerOf(req, res);
    if (!o) return;
    const m = await ownMembership(o, req.params.id, res);
    if (!m) return;
    if (m.status !== "invitado") return bad(res, "Solo se reenvían invitaciones pendientes.", "INVALID_STATE", 409);
    if ((await repo().countTokensSince(m.staffUserId, "invite", new Date(Date.now() - 3_600_000), m.id)) >= 3) return bad(res, "Demasiados reenvíos. Inténtalo en una hora.", "RATE_LIMITED", 429);
    await sendInvite(o, m);
    await ownerAudit(req, o, "staff.invite_resent", `membership:${m.id}`);
    res.json({ ok: true });
  })
);

/** Immediate revocation: membership revoked, its sessions closed, pending invitations invalidated. */
teamRouter.post(
  "/staff/:id/revoke",
  wrap(async (req, res) => {
    const o = await ownerOf(req, res);
    if (!o) return;
    const m = await ownMembership(o, req.params.id, res);
    if (!m) return;
    if (m.status === "revocado") return res.json({ ok: true });
    await repo().updateMembership(m.id, { status: "revocado", revokedAt: new Date() });
    await repo().invalidateTokens(m.staffUserId, "invite", m.id);
    let closed = 0;
    for (const s of await repo().listSessions(m.staffUserId)) {
      if (s.membershipId === m.id && !s.revokedAt) {
        await repo().updateSession(s.id, { revokedAt: new Date(), revokedReason: "membership_revoked" });
        closed++;
      }
    }
    await ownerAudit(req, o, "staff.revoked", `membership:${m.id}`, { sessionsClosed: closed });
    res.json({ ok: true, sessionsClosed: closed });
  })
);

teamRouter.get(
  "/staff/:id/sessions",
  wrap(async (req, res) => {
    const o = await ownerOf(req, res);
    if (!o) return;
    const m = await ownMembership(o, req.params.id, res);
    if (!m) return;
    const rows = (await repo().listSessions(m.staffUserId)).filter((s) => s.membershipId === m.id);
    res.json({ items: rows.map((s) => ({ id: s.id, createdAt: s.createdAt, lastSeenAt: s.lastSeenAt, revokedAt: s.revokedAt, revokedReason: s.revokedReason, userAgent: s.userAgent })) });
  })
);

teamRouter.get(
  "/settings",
  wrap(async (req, res) => {
    const o = await ownerOf(req, res);
    if (!o) return;
    const s = await repo().getSettings(ownerKeyOf(o.ownerType, o.ownerId));
    res.json({ requireTotp: Boolean(s?.requireTotp), ownerIsProfessional: o.ownerType === "doctor" ? true : (s?.ownerIsProfessional ?? null), signatureRequired: s?.signatureRequired ?? true });
  })
);
teamRouter.put(
  "/settings",
  wrap(async (req, res) => {
    const o = await ownerOf(req, res);
    if (!o) return;
    const b = req.body ?? {};
    if (typeof b.requireTotp !== "boolean") return bad(res, "requireTotp debe ser verdadero o falso.");
    if (b.ownerIsProfessional !== undefined && b.ownerIsProfessional !== null && typeof b.ownerIsProfessional !== "boolean") return bad(res, "ownerIsProfessional inválido.");
    if (b.signatureRequired !== undefined && typeof b.signatureRequired !== "boolean") return bad(res, "signatureRequired inválido.");
    const key = ownerKeyOf(o.ownerType, o.ownerId);
    const prev = await repo().getSettings(key);
    const next = {
      ownerKey: key,
      requireTotp: b.requireTotp,
      // Self-declaration only; it grants nothing until a signer is verified by an admin (B4).
      ownerIsProfessional: o.ownerType === "doctor" ? true : b.ownerIsProfessional === undefined ? (prev?.ownerIsProfessional ?? null) : b.ownerIsProfessional,
      signatureRequired: b.signatureRequired === undefined ? (prev?.signatureRequired ?? true) : b.signatureRequired,
    };
    await repo().upsertSettings(next);
    await ownerAudit(req, o, "staff.settings_changed", `settings:${o.ownerType}`, { requireTotp: next.requireTotp, ownerIsProfessional: next.ownerIsProfessional, signatureRequired: next.signatureRequired });
    res.json(next);
  })
);
