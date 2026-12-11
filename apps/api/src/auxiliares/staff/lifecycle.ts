/**
 * Auxiliares B5 — membership lifecycle: revocation with pending-work hand-over, account
 * deactivation, retention anonymization (photo + email; staff users have no phone field) and the
 * platform-admin commands (sweep, manual anonymize, owner-account recovery). Every step is audited
 * on the entity's chain with IDs only (no names, cédulas, emails or free text in payloads).
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import { audit, buildActorSnapshot } from "../audit";
import { notify, registerNotificationType } from "../notifications";
import { getSigningRepository, type DocRow } from "../signing/store";
import { chainKeyOf, ownerName, sendStaffMail } from "./service";
import { getStaffRepository, type MembershipRow, type StaffUserRow } from "./store";

/** Current staff repository. */
const repo = () => getStaffRepository();
/** Current signing repository. */
const sign = () => getSigningRepository();
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const DAY = 86_400_000;

registerNotificationType("staff.revoked", () => ({ title: "Se revocó el acceso de un auxiliar", subject: "DoctoresRD: acceso de auxiliar revocado", text: "Se revocó el acceso de un auxiliar de tu equipo. Sus sesiones se cerraron de inmediato.\n\nEste es un mensaje automático de DoctoresRD. No respondas a este correo." }));
registerNotificationType("owner.recovery", () => ({ title: "Recuperación manual de la cuenta", subject: "DoctoresRD: recuperación manual de tu cuenta", text: "El equipo de soporte de DoctoresRD inició la recuperación manual de tu cuenta. Todas las sesiones se cerraron y debes crear una contraseña nueva con el enlace enviado a tu correo. Si no lo solicitaste, contacta a soporte de inmediato.\n\nEste es un mensaje automático de DoctoresRD. No respondas a este correo." }));

/** Retention after the last revocation before photo + email are anonymized. Default 12 months. */
function retentionMonths(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.AUX_RETENTION_MONTHS);
  return Number.isInteger(n) && n >= 1 && n <= 12 ? n : 12;
}
/** Date that is "months" (30-day months) before now. */
const cutoff = (now: Date, months: number) => new Date(now.getTime() - months * 30 * DAY);

type PendingItem = { id: string; docType: string; status: string; reason: "preparado" | "asignado" };
/** Unsigned documents prepared by this membership, or waiting for its signature. */
export async function pendingFor(m: MembershipRow): Promise<PendingItem[]> {
  const own = { ownerType: m.ownerType, ownerId: m.ownerId };
  const out: PendingItem[] = [];
  const open = (d: DocRow) => d.status === "borrador" || d.status === "pendiente_firma";
  for (const d of (await sign().listDocs({ ...own, preparedMembershipId: m.id })).filter(open)) out.push({ id: d.id, docType: d.docType, status: d.status, reason: "preparado" });
  const signers = await sign().listSigners({ ...own, membershipId: m.id });
  for (const s of signers) {
    for (const d of await sign().listDocs({ ...own, assignedSigner: `signer:${s.id}`, status: "pendiente_firma" })) {
      if (!out.some((x) => x.id === d.id)) out.push({ id: d.id, docType: d.docType, status: d.status, reason: "asignado" });
    }
  }
  return out;
}

/** Lifecycle error with HTTP status and code. */
export class LifecycleError extends Error {
  constructor(public status: number, public code: string, msg: string) {
    super(msg);
  }
}

/**
 * Revoke one membership. `reassignTo` ("owner" or an active membership id of the SAME entity) is
 * required when there is pending work. Documents waiting for this person's signature go back to
 * draft; their signer entry is deactivated.
 */
export async function revokeMembership(m: MembershipRow, opts: { reassignTo?: string | null; notifyStaff: boolean; now?: Date }) {
  const now = opts.now ?? new Date();
  const pending = await pendingFor(m);
  let target: { type: string; id: string; membershipId: string | null } | null = null;
  if (pending.length) {
    const r = opts.reassignTo;
    if (r === "owner") target = { type: "owner", id: m.ownerId, membershipId: null };
    else if (typeof r === "string" && ID.test(r) && r !== m.id) {
      const t = await repo().getMembership(r);
      if (!t || t.ownerType !== m.ownerType || t.ownerId !== m.ownerId || t.status !== "activo") throw new LifecycleError(400, "INVALID_REASSIGN", "Elige a quién pasar los documentos pendientes.");
      target = { type: "staff", id: t.staffUserId, membershipId: t.id };
    } else throw new LifecycleError(409, "PENDING_ITEMS", "Esta persona tiene documentos sin firmar. Elige a quién pasarlos antes de revocar.");
  }
  await repo().updateMembership(m.id, { status: "revocado", revokedAt: now });
  await repo().invalidateTokens(m.staffUserId, "invite", m.id);
  let sessionsClosed = 0;
  for (const s of await repo().listSessions(m.staffUserId)) {
    if (s.membershipId === m.id && !s.revokedAt) {
      await repo().updateSession(s.id, { revokedAt: now, revokedReason: "membership_revoked" });
      sessionsClosed++;
    }
  }
  let reassigned = 0;
  let returned = 0;
  for (const p of pending) {
    const d = await sign().getDoc(p.id);
    if (!d) continue;
    const patch: Partial<DocRow> = { updatedAt: now };
    if (p.reason === "preparado" && target) Object.assign(patch, { preparedByType: target.type, preparedById: target.id, preparedMembershipId: target.membershipId });
    if (p.reason === "asignado") Object.assign(patch, { status: "borrador", assignedSigner: null, submittedAt: null });
    if (await sign().updateDoc(d.id, d.status, patch)) {
      if (p.reason === "asignado") returned++;
      else reassigned++;
    }
  }
  for (const s of await sign().listSigners({ ownerType: m.ownerType, ownerId: m.ownerId, membershipId: m.id })) {
    if (s.status !== "inactivo") await sign().updateSigner(s.id, { status: "inactivo", deactivatedAt: now });
  }
  // Last membership gone → the account is deactivated (login already needs an active membership).
  const others = (await repo().listMemberships({ staffUserId: m.staffUserId })).filter((x) => x.id !== m.id && x.status !== "revocado");
  const deactivated = others.length === 0;
  if (deactivated) {
    await repo().revokeSessions(m.staffUserId, "account_deactivated");
    await repo().updateUser(m.staffUserId, { deactivatedAt: now });
  }
  if (opts.notifyStaff) {
    const u = await repo().getUser(m.staffUserId);
    const who = ownerName(m.ownerType, m.ownerId) ?? "Una entidad de DoctoresRD";
    if (u && !u.anonymizedAt) void sendStaffMail(u.email, "Tu acceso como auxiliar fue revocado", [`${who} revocó tu acceso como auxiliar en DoctoresRD. Tus sesiones en esa entidad se cerraron.`, "Si crees que es un error, comunícate directamente con la entidad."], undefined, "aux_staff_revoked");
  }
  await notify({ recipientType: m.ownerType, recipientId: m.ownerId, type: "staff.revoked", payload: { membershipId: m.id } });
  return { sessionsClosed, reassigned, returned, deactivated, pending: pending.length };
}

/** Placeholder email for an anonymized staff account (never deliverable). */
const anonEmail = (id: string) => `anon-${id.toLowerCase()}@anonimizado.invalid`;
/** Anonymize photo + email of one user. Names and the encrypted/masked cédula are kept (audit). */
async function anonymizeUser(u: StaffUserRow, now = new Date()): Promise<boolean> {
  if (u.anonymizedAt) return false;
  const ms = await repo().listMemberships({ staffUserId: u.id });
  if (ms.some((m) => m.status !== "revocado")) return false;
  await repo().revokeSessions(u.id, "anonymized");
  await repo().updateUser(u.id, { email: anonEmail(u.id), photoEnc: null, totpSecretEnc: null, totpEnabledAt: null, recoveryCodeHashes: [], passwordHash: null, anonymizedAt: now, deactivatedAt: u.deactivatedAt ?? now });
  for (const m of ms) await repo().invalidateTokens(u.id, "invite", m.id);
  return true;
}

/** Audit snapshot of the admin performing a lifecycle action. */
const adminActor = (req: Request) => buildActorSnapshot({ userId: req.auth?.sub ?? "admin", role: "admin", name: "Administración DoctoresRD" });
/** Writes a lifecycle audit event on every chain the staff user belonged to. */
async function logFor(u: StaffUserRow, action: string, after: Record<string, unknown>, req?: Request) {
  const actor = req ? adminActor(req) : buildActorSnapshot({ userId: "system", role: "system", name: "Sistema DoctoresRD" });
  for (const m of await repo().listMemberships({ staffUserId: u.id })) {
    await audit.log({ chainKey: chainKeyOf(m.ownerType, m.ownerId), actor, action, object: `staff:${u.id}`, after, req });
  }
}

/** Sweep: anonymize every user whose LAST revocation is older than the retention period. */
export async function anonymizationSweep(now = new Date(), opts: { dryRun?: boolean; req?: Request } = {}): Promise<{ candidates: number; anonymized: number; retentionMonths: number }> {
  const months = retentionMonths();
  const limit = cutoff(now, months);
  const byUser = new Map<string, MembershipRow[]>();
  for (const m of await repo().listMemberships({ status: "revocado" })) byUser.set(m.staffUserId, [...(byUser.get(m.staffUserId) ?? []), m]);
  let candidates = 0;
  let anonymized = 0;
  for (const uid of byUser.keys()) {
    const all = await repo().listMemberships({ staffUserId: uid });
    if (all.some((m) => m.status !== "revocado")) continue;
    const last = Math.max(...all.map((m) => +(m.revokedAt ?? now)));
    if (last > +limit) continue;
    const u = await repo().getUser(uid);
    if (!u || u.anonymizedAt) continue;
    candidates++;
    if (opts.dryRun) continue;
    if (await anonymizeUser(u, now)) {
      anonymized++;
      await logFor(u, "staff.anonymized", { mode: opts.req ? "admin_sweep" : "scheduled_sweep", retentionMonths: months }, opts.req);
    }
  }
  return { candidates, anonymized, retentionMonths: months };
}

/* ---------------- platform admin router (mounted under requireAdminAuth) ---------------- */
export const adminLifecycleRouter = Router();
/** Wraps an async handler so rejections reach Express' error handler. */
const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch(next);
};
const TICKET = /^[A-Za-z0-9-]{3,40}$/;

/** Admin: anonymizes staff accounts inactive beyond the retention period. */
adminLifecycleRouter.post("/anonymization/sweep", wrap(async (req, res) => {
  res.json(await anonymizationSweep(new Date(), { dryRun: req.body?.dryRun === true, req }));
}));

/** Admin: anonymizes one staff account now (audit history keeps only ids). */
adminLifecycleRouter.post("/staff/:id/anonymize", wrap(async (req, res) => {
  const id = String(req.params.id);
  const u = ID.test(id) ? await repo().getUser(id) : null;
  if (!u) return res.status(404).json({ error: "No encontrado.", code: "NOT_FOUND" });
  if (req.body?.confirm !== true) return res.status(400).json({ error: "Confirma la anonimización.", code: "CONFIRM_REQUIRED" });
  if (u.anonymizedAt) return res.json({ ok: true, already: true });
  if (!(await anonymizeUser(u))) return res.status(409).json({ error: "La persona todavía tiene accesos activos o invitaciones abiertas.", code: "HAS_MEMBERSHIPS" });
  await logFor(u, "staff.anonymized", { mode: "admin_manual" }, req);
  res.json({ ok: true });
}));

/**
 * Manual owner-account recovery (support procedure, see docs): closes every session of the owner,
 * sends the standard single-use reset link to the email on file (never to the admin), notifies
 * the entity and audits on its chain. `ticket` is the support case reference (no free text).
 */
adminLifecycleRouter.post("/owner-recovery/:type/:id", wrap(async (req, res) => {
  const type = String(req.params.type);
  const id = String(req.params.id);
  const ticket = req.body?.ticket;
  if (!["doctor", "pharmacy", "laboratory"].includes(type) || !ID.test(id)) return res.status(404).json({ error: "No encontrado.", code: "NOT_FOUND" });
  if (typeof ticket !== "string" || !TICKET.test(ticket) || req.body?.identityVerified !== true) {
    return res.status(400).json({ error: "Indica el número de caso y confirma que verificaste la identidad.", code: "VALIDATION_ERROR" });
  }
  let email: string | null = null;
  let name = "";
  let reset: { resetUrl: string; expiresAt: string };
  if (type === "doctor") {
    const { doctorCredentials, doctorSessionVersion, createPasswordReset } = await import("../../data/authStore");
    const cred = doctorCredentials.find((c) => c.doctorId === id);
    if (!cred) return res.status(404).json({ error: "No encontrado.", code: "NOT_FOUND" });
    cred.sessionVersion = doctorSessionVersion(cred) + 1;
    email = cred.email;
    name = ownerName("doctor", id) ?? "";
    reset = createPasswordReset(id);
  } else {
    const { getFacility, createAccountPasswordReset } = await import("../../data/accountStore");
    const f = getFacility(id);
    if (!f || f.kind !== type) return res.status(404).json({ error: "No encontrado.", code: "NOT_FOUND" });
    f.sessionVersion = (f.sessionVersion ?? 0) + 1;
    email = f.email ?? null;
    name = f.name;
    reset = createAccountPasswordReset("facility", id);
  }
  const { deliverAdminPasswordReset } = await import("../../services/passwordResetEmail");
  const delivery = email ? await deliverAdminPasswordReset({ to: email, name, resetUrl: reset.resetUrl, expiresAt: reset.expiresAt, ...(type === "doctor" ? { doctorId: id } : {}) }) : { emailed: false };
  await notify({ recipientType: type as "doctor", recipientId: id, type: "owner.recovery", payload: {}, email: false });
  await audit.log({ chainKey: chainKeyOf(type, id), actor: adminActor(req), action: "owner.recovery", object: `${type}:${id}`, after: { ticket, sessionsClosed: true, resetEmailed: !!delivery.emailed }, req });
  res.json({ ok: true, sessionsClosed: true, emailed: !!delivery.emailed });
}));
