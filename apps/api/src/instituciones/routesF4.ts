/**
 * Instituciones F4 — administradores y auxiliares propios.
 * Dueño: gestiona administradores (inst.users.manage). Administradores: gestionan auxiliares
 * (inst.staff.manage) y solo pueden otorgar permisos que ellos mismos tienen (anti-escalada).
 * Todo pasa por can(). Bitácora solo con IDs y nombres de permiso.
 */
import { Router, type Request } from "express";
import bcrypt from "bcryptjs";
import { isValidEmail, sendMail } from "../services/mail";
import { createLimiter, sendRateLimited } from "../services/rateLimit";
import { getClientIp } from "../services/reviewSecurity";
import { can } from "../auxiliares/can";
import { currentLegalDocs } from "../auxiliares/staff/legal";
import { newId, newToken, passwordProblem, sha256 } from "../auxiliares/staff/crypto";
import { instDb } from "./db";
import { instCsrf, reauthFresh, requireInst, snapshotOf } from "./auth";
import { forbidden, instAudit, InstError, invalid, notFound, requireInstPerm, text, wrap } from "./common";
import { INST_TEMPLATES, instChainKey, isInstPermission } from "./permissions";
import { instAcceptedConfidentiality, instPendingLegal } from "./staffLegal";

const INVITE_HOURS = 72;
const activateLimiter = createLimiter(20, 15 * 60_000, "inst-activate");
/** Web base URL for links in emails. */
const web = () => (process.env.WEB_BASE_URL ?? "https://www.doctoresrd.com").replace(/\/$/, "");

/** Validates a list of institution permissions. */
function parsePerms(b: Record<string, unknown>): string[] {
  const raw = typeof b.template === "string" && INST_TEMPLATES[b.template] ? INST_TEMPLATES[b.template] : b.permissions;
  if (!Array.isArray(raw) || raw.length > 20) throw invalid("Permisos inválidos.");
  const out = [...new Set(raw.filter((p): p is string => typeof p === "string"))];
  if (out.length !== raw.length || !out.every(isInstPermission)) throw invalid("Permisos inválidos.");
  return out.sort();
}
/** Quién puede gestionar a quién. Anti-escalada: un administrador solo otorga lo que tiene. */
async function assertCanManage(req: Request, targetRole: string, perms: string[]) {
  const c = req.inst!;
  if (targetRole === "admin") await requireInstPerm(req, "inst.users.manage");
  else if (targetRole === "staff") await requireInstPerm(req, "inst.staff.manage");
  else throw forbidden();
  if (c.actor.role !== "owner") for (const p of perms) if (!(await can(c.actor, p, { chainKey: c.chainKey }))) throw forbidden();
}
/** Institution user as returned by the API. */
const view = (u: { id: string; name: string; email: string; role: string; permissions: string[]; status: string; lastLoginAt: Date | null }, conf: boolean) =>
  ({ id: u.id, name: u.name, email: u.email, role: u.role, permissions: u.permissions, status: u.status, lastLoginAt: u.lastLoginAt, confidentialityAccepted: conf });

/** Terms acceptance and institution user management routes. */
export function instF4Router(): Router {
  const r = Router();
  r.use(instCsrf);

  // ----- activación de invitación (pública, token de un solo uso) -----
  r.post("/activar", wrap(async (req, res) => {
    const k = getClientIp(req);
    if (activateLimiter.isLimited(k)) return sendRateLimited(res, activateLimiter.retryAfterSeconds(k));
    activateLimiter.record(k);
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (typeof b.token !== "string" || b.token.length > 200) throw invalid("Enlace inválido o vencido.", "INVITE_INVALID");
    const u = await instDb().instUser.findUnique({ where: { inviteTokenHash: sha256(b.token) } });
    if (!u || u.status !== "invitado" || !u.inviteExpiresAt || u.inviteExpiresAt < new Date()) throw invalid("Enlace inválido o vencido.", "INVITE_INVALID");
    const pw = passwordProblem(b.password, [u.email, u.name]);
    if (pw) throw invalid(pw, "WEAK_PASSWORD");
    const hash = await bcrypt.hash(b.password as string, 12);
    const n = await instDb().instUser.updateMany({ where: { id: u.id, status: "invitado", inviteTokenHash: u.inviteTokenHash }, data: { passwordHash: hash, status: "activo", inviteTokenHash: null, inviteExpiresAt: null } });
    if (!n.count) throw invalid("Enlace inválido o vencido.", "INVITE_INVALID");
    await instAudit(req, instChainKey(u.institutionId), snapshotOf(u), "inst.user.activated", { object: u.id });
    res.json({ ok: true });
  }));

  // ----- documentos del personal (incl. Acuerdo de Confidencialidad) -----
  r.get("/legal", requireInst(), wrap(async (req, res) => {
    const pending = await instPendingLegal(req.inst!.user.id);
    res.json({ pending: pending.map(({ document, title, version, text: t, textHash }) => ({ document, title, version, text: t, textHash })) });
  }));
  /** Accepts the current terms (stores version and text hash). */
  r.post("/legal/aceptar", requireInst(), wrap(async (req, res) => {
    const c = req.inst!;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const d = currentLegalDocs().find((x) => x.document === b.document);
    if (!d || b.version !== d.version || b.textHash !== d.textHash) throw invalid("El documento cambió. Vuelve a leerlo.", "LEGAL_STALE");
    await instDb().instUserLegal.upsert({
      where: { userId_document_version_textHash: { userId: c.user.id, document: d.document, version: d.version, textHash: d.textHash } },
      create: { id: newId("iul"), userId: c.user.id, document: d.document, version: d.version, textHash: d.textHash },
      update: {},
    });
    await instAudit(req, c.chainKey, c.snapshot, "inst.user.legal_accepted", { object: c.user.id, after: { document: d.document, version: d.version, textHash: d.textHash } });
    res.json({ ok: true, pending: (await instPendingLegal(c.user.id)).length });
  }));

  // ----- gestión de usuarios -----
  r.get("/usuarios", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.staff.manage");
    const c = req.inst!;
    const users = await instDb().instUser.findMany({ where: { institutionId: c.institution.id }, orderBy: { createdAt: "asc" } });
    const out = [];
    for (const u of users) out.push(view(u, await instAcceptedConfidentiality(u.id)));
    res.json({ users: out, templates: INST_TEMPLATES });
  }));

  /** Invites a user. */
  r.post("/usuarios", requireInst(), wrap(async (req, res) => {
    const c = req.inst!;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const role = b.role === "admin" ? "admin" : b.role === "staff" ? "staff" : null;
    if (!role) throw invalid("Rol inválido.");
    const perms = parsePerms(b);
    await assertCanManage(req, role, perms);
    if (role === "admin" && !reauthFresh(c)) throw new InstError(403, "REAUTH_REQUIRED", "Confirma tu contraseña.");
    const name = text(b.name, 120);
    const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
    if (!name || !isValidEmail(email)) throw invalid("Nombre y correo válidos son obligatorios.");
    if (await instDb().instUser.findUnique({ where: { email } })) throw new InstError(409, "EMAIL_TAKEN", "Ese correo ya tiene una cuenta de institución.");
    const token = newToken();
    const u = await instDb().instUser.create({ data: { id: newId("iu"), institutionId: c.institution.id, email, name, role, permissions: perms, status: "invitado", inviteTokenHash: sha256(token), inviteExpiresAt: new Date(Date.now() + INVITE_HOURS * 3600_000), invitedBy: c.user.id } });
    await instAudit(req, c.chainKey, c.snapshot, "inst.user.invited", { object: u.id, after: { role, permissions: perms } });
    await sendMail({ to: email, tag: "inst_user_invite", subject: `DoctoresRD: invitación de ${c.institution.name}`,
      text: `${c.user.name} le invitó a la cuenta de ${c.institution.name} en DoctoresRD.\n\nActive su acceso (vence en ${INVITE_HOURS} horas): ${web()}/instituciones/activar#${token}` }).catch(() => undefined);
    res.status(201).json({ user: view(u, false) });
  }));

  /** Edits a user's role or permissions. */
  r.patch("/usuarios/:id", requireInst(), wrap(async (req, res) => {
    const c = req.inst!;
    const u = await instDb().instUser.findFirst({ where: { id: String(req.params.id), institutionId: c.institution.id } });
    if (!u || u.role === "owner") throw notFound();
    const perms = parsePerms((req.body ?? {}) as Record<string, unknown>);
    await assertCanManage(req, u.role, [...new Set([...perms, ...u.permissions])]);
    if (u.id === c.user.id) throw forbidden();
    await instDb().instUser.update({ where: { id: u.id }, data: { permissions: perms, sessionVersion: { increment: 1 } } });
    await instAudit(req, c.chainKey, c.snapshot, "inst.user.permissions_changed", { object: u.id, before: { permissions: u.permissions }, after: { permissions: perms } });
    res.json({ ok: true });
  }));

  /** Revokes a user's access. */
  r.post("/usuarios/:id/revocar", requireInst(), wrap(async (req, res) => {
    const c = req.inst!;
    const u = await instDb().instUser.findFirst({ where: { id: String(req.params.id), institutionId: c.institution.id } });
    if (!u || u.role === "owner") throw notFound();
    if (u.id === c.user.id) throw forbidden();
    await assertCanManage(req, u.role, u.permissions);
    await instDb().$transaction([
      instDb().instUser.update({ where: { id: u.id }, data: { status: "revocado", sessionVersion: { increment: 1 }, inviteTokenHash: null, inviteExpiresAt: null } }),
      instDb().instSession.updateMany({ where: { userId: u.id, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await instAudit(req, c.chainKey, c.snapshot, "inst.user.revoked", { object: u.id });
    res.json({ ok: true });
  }));
  return r;
}
