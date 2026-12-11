/**
 * Auxiliares B3 — effective permissions, ceiling rule (anti-escalation) and grant/revoke.
 * Everything is read from the repository on EVERY call (decision 3): a change applies on
 * the very next request, and an expired grant stops working even before the sweep runs.
 */
import { audit, buildActorSnapshot, type ActorSnapshot } from "../audit";
import { notify, registerNotificationType } from "../notifications";
import { newId } from "../staff/crypto";
import { chainKeyOf, fullName, sendStaffMail } from "../staff/service";
import { getStaffRepository, type MembershipRow, type OwnerType } from "../staff/store";
import { getPermission, needsReauth, TEMPLATES } from "./registry";
import { getPermissionRepository, type GrantRow } from "./store";

for (const [type, title] of [["staff.permissions_changed", "Cambio en tus permisos"], ["staff.permission_expired_owner", "Venció un permiso de tu equipo"], ["staff.access_requested", "Solicitud de acceso de un auxiliar"], ["staff.access_resolved", "Respuesta a tu solicitud de acceso"]] as const)
  registerNotificationType(type, (p) => {
    const text = typeof p.text === "string" ? p.text.slice(0, 300) : title;
    return { title: text, subject: `DoctoresRD: ${title.toLowerCase()}`, text: `${text}\n\nEste es un mensaje automático de DoctoresRD. No respondas a este correo.` };
  });

/** How long a password re-prompt stays valid (5 minutes). */
export const REAUTH_MS = 5 * 60_000;
const MAX_EXPIRY_MS = 366 * 86_400_000;

/** A grant is live until it is revoked or its expiry passes. */
export const isLive = (g: GrantRow, now = new Date()) => !g.revokedAt && (!g.expiresAt || new Date(g.expiresAt) > now);

/** Live grants of an ACTIVE membership (anything else holds nothing). */
export async function effectiveGrants(membershipId: string, now = new Date()): Promise<GrantRow[]> {
  const m = await getStaffRepository().getMembership(membershipId);
  if (!m || m.status !== "activo") return [];
  return (await getPermissionRepository().listGrants([membershipId])).filter((g) => isLive(g, now));
}

/** B6 grant modes: "directo" acts at once; "con_aprobacion" (critical only) only lets staff REQUEST the action. */
const MODES = ["directo", "con_aprobacion"] as const;
type GrantMode = (typeof MODES)[number];
/** Grant mode: direct, or "con_aprobacion" (each use waits for the professional's approval). */
export const modeOf = (g: Pick<GrantRow, "mode">): GrantMode => (g.mode === "con_aprobacion" ? "con_aprobacion" : "directo");

/** Direct hold only: a "con_aprobacion" grant never lets the action run without a professional's approval. */
export async function holds(membershipId: string, permission: string, res: { chainKey?: string; professionalId?: string; viaApproval?: boolean } = {}, now = new Date()): Promise<boolean> {
  if (!getPermission(permission)) return false;
  const m = await getStaffRepository().getMembership(membershipId);
  if (!m || m.status !== "activo") return false;
  if (res.chainKey && res.chainKey !== chainKeyOf(m.ownerType, m.ownerId)) return false;
  const want: GrantMode = res.viaApproval ? "con_aprobacion" : "directo";
  return (await effectiveGrants(membershipId, now)).some((g) => g.permission === permission && modeOf(g) === want && (!g.professionalIds.length || (!!res.professionalId && g.professionalIds.includes(res.professionalId))));
}

/** Who is changing permissions: the owner (bearer) or a staff member with gestionar_auxiliares. */
export type Supervisor =
  | { type: "owner"; ownerType: OwnerType; ownerId: string; snapshot: ActorSnapshot; reauthFresh: boolean }
  | { type: "staff"; ownerType: OwnerType; ownerId: string; membership: MembershipRow; snapshot: ActorSnapshot; reauthFresh: boolean; /** B6: holds gestionar_auxiliares only "con_aprobacion" */ approval?: boolean };

/** Permission error carrying an HTTP status and machine-readable code. */
export class PermError extends Error {
  constructor(public status: number, public code: string, msg: string) {
    super(msg);
  }
}
/** 403 PermError. */
const deny = (msg: string, code = "FORBIDDEN") => new PermError(403, code, msg);

/** One requested change to a team member's permissions. */
export type GrantChange = { membershipId: string; permission: string; op: "grant" | "revoke"; expiresAt?: string | null; professionalIds?: string[]; mode?: string };
type Prepared = { mode: GrantMode; m: MembershipRow; permission: string; op: "grant" | "revoke"; expiresAt: Date | null; professionalIds: string[] };

/** Scope ⊆ ceiling scope (empty = whole entity). */
const scopeWithin = (inner: string[], outer: string[]) => !outer.length || (inner.length > 0 && inner.every((p) => outer.includes(p)));

/** Loads the target membership and checks it belongs to the supervisor's entity. */
async function targetOf(s: Supervisor, membershipId: string): Promise<MembershipRow> {
  const m = typeof membershipId === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(membershipId) ? await getStaffRepository().getMembership(membershipId) : null;
  if (!m || m.ownerType !== s.ownerType || m.ownerId !== s.ownerId) throw new PermError(404, "NOT_FOUND", "No encontrado.");
  return m;
}

/** Validates one change against every rule. Throws PermError. */
export async function prepareChange(s: Supervisor, c: GrantChange, now = new Date()): Promise<Prepared> {
  const m = await targetOf(s, c.membershipId);
  const def = getPermission(c.permission);
  if (!def) throw new PermError(400, "VALIDATION_ERROR", "Permiso desconocido.");
  if (c.op !== "grant" && c.op !== "revoke") throw new PermError(400, "VALIDATION_ERROR", "Operación inválida.");
  if (m.kind !== "auxiliar") throw deny("Solo se administran permisos de auxiliares.");
  if (m.status === "revocado") throw new PermError(409, "INVALID_STATE", "Esa persona ya no tiene acceso.");
  const mode: GrantMode = c.mode === undefined || c.mode === null || c.mode === "" ? "directo" : (c.mode as GrantMode);
  if (!MODES.includes(mode)) throw new PermError(400, "VALIDATION_ERROR", "Modo inválido.");
  if (mode === "con_aprobacion" && def.risk !== "critico") throw new PermError(400, "VALIDATION_ERROR", "El modo con aprobación solo aplica a permisos críticos.");
  let expiresAt: Date | null = null;
  if (c.op === "grant" && c.expiresAt) {
    expiresAt = new Date(c.expiresAt);
    if (Number.isNaN(+expiresAt) || +expiresAt <= +now || +expiresAt - +now > MAX_EXPIRY_MS) throw new PermError(400, "VALIDATION_ERROR", "Vencimiento inválido (debe ser futuro y menor de un año).");
  }
  const pids = c.op === "grant" ? [...new Set(c.professionalIds ?? [])] : [];
  if (!pids.every((p) => typeof p === "string")) throw new PermError(400, "VALIDATION_ERROR", "Alcance inválido.");
  // Valid professionals of the entity: a doctor owner is its own single professional; facilities
  // get their professionals with the B4 signer list (until then only "whole entity").
  const valid = s.ownerType === "doctor" ? [s.ownerId] : [];
  if (pids.some((p) => !valid.includes(p))) throw new PermError(400, "VALIDATION_ERROR", "Alcance inválido: profesional no pertenece a la entidad.");
  if (c.op === "grant" && needsReauth(def.key) && !s.reauthFresh) throw new PermError(401, "REAUTH_REQUIRED", "Confirma tu contraseña para otorgar un permiso sensible o crítico.");

  if (s.type === "staff") {
    // Ceiling rule (spec B3 §3).
    const mine = await effectiveGrants(s.membership.id, now);
    if (!mine.some((g) => g.permission === "gestionar_auxiliares")) throw deny("No tienes permiso para gestionar auxiliares.");
    if (m.id === s.membership.id || m.staffUserId === s.membership.staffUserId) throw deny("No puedes modificar tus propios permisos.");
    if (def.ownerOnlyGrant) throw deny("Solo el propietario o un profesional firmante puede otorgar este permiso.");
    const theirs = await effectiveGrants(m.id, now);
    for (const t of theirs) {
      const mineSame = mine.filter((g) => g.permission === t.permission);
      if (!mineSame.some((g) => (modeOf(g) === "directo" || modeOf(t) === "con_aprobacion") && scopeWithin(t.professionalIds, g.professionalIds))) throw deny("No puedes administrar a alguien con más permisos que tú.");
    }
    if (c.op === "grant") {
      const ceil = mine.filter((g) => g.permission === def.key);
      // B6: a "con_aprobacion" ceiling can only be passed on "con_aprobacion" (never escalated to directo).
      const ok = ceil.some((g) => (modeOf(g) === "directo" || mode === "con_aprobacion") && scopeWithin(pids, g.professionalIds) && (!g.expiresAt || (expiresAt !== null && expiresAt <= new Date(g.expiresAt))));
      if (!ok) throw deny("No puedes otorgar un permiso que no tienes, ni con mayor alcance o duración que el tuyo.");
    }
  }
  return { m, permission: def.key, op: c.op, expiresAt, professionalIds: pids, mode: c.op === "grant" ? mode : "directo" };
}

/** Human name of a permission key (falls back to the key). */
const PERM_NAME = (k: string) => getPermission(k)?.name ?? k;

/** Applies a validated change; returns true when something changed. */
export async function applyChange(s: Supervisor, p: Prepared, req: import("express").Request | undefined, now = new Date(), extra: Record<string, unknown> = {}): Promise<GrantRow | null> {
  const r = getPermissionRepository();
  const live = (await r.listGrants([p.m.id])).filter((g) => g.permission === p.permission && isLive(g, now));
  const by = { revokedAt: now, revokedByType: s.type, revokedById: s.snapshot.userId ?? s.ownerId };
  if (p.op === "revoke") {
    if (!live.length) return null;
    await r.revokeGrants(p.m.id, p.permission, { ...by, revokedReason: "manual" });
    await logChange(s, p, "staff.permission_revoked", req, { grants: live.map((g) => g.id), ...extra });
    await tellStaff(p.m, `Se retiró tu permiso: ${PERM_NAME(p.permission)}.`);
    return live[0];
  }
  // createGrant atomically replaces all open rows under the membership lock.
  const g: GrantRow = {
    id: newId("pg"), membershipId: p.m.id, permission: p.permission, professionalIds: p.professionalIds, mode: p.mode, expiresAt: p.expiresAt,
    grantedByType: s.type, grantedById: s.snapshot.userId ?? s.ownerId, grantedAt: now, revokedAt: null, revokedByType: null, revokedById: null, revokedReason: null,
  };
  await r.createGrant(g);
  await logChange(s, p, "staff.permission_granted", req, { grant: g.id, risk: getPermission(p.permission)!.risk, mode: p.mode, expiresAt: p.expiresAt, professionalIds: p.professionalIds, replaced: live.map((x) => x.id), ...extra });
  await tellStaff(p.m, `Se te otorgó el permiso: ${PERM_NAME(p.permission)}${p.expiresAt ? " (con vencimiento)" : ""}.`);
  return g;
}

/** Writes the audit event and notifies the affected auxiliar. */
async function logChange(s: Supervisor, p: Prepared, action: string, req: import("express").Request | undefined, after: Record<string, unknown>) {
  await audit.log({ chainKey: chainKeyOf(s.ownerType, s.ownerId), actor: s.snapshot, action, object: `membership:${p.m.id}`, after: { permission: p.permission, targetStaffUserId: p.m.staffUserId, ...after }, req });
}

/** In-app notification + email to the affected staff member (no patient data). */
async function tellStaff(m: MembershipRow, text: string): Promise<void> {
  await notify({ recipientType: "staff", recipientId: m.id, type: "staff.permissions_changed", payload: { text } });
  const u = await getStaffRepository().getUser(m.staffUserId);
  if (u) void sendStaffMail(u.email, "Cambio en tus permisos de DoctoresRD (Auxiliares)", [text, "El cambio ya está vigente."], undefined, "aux_permission_changed");
}

/** Grants the normal permissions of a template (a starting point; nothing is removed). */
export async function applyTemplate(s: Supervisor, membershipId: string, template: string, req?: import("express").Request): Promise<number> {
  const t = TEMPLATES[template];
  if (!t) throw new PermError(400, "VALIDATION_ERROR", "Plantilla inválida.");
  let n = 0;
  for (const permission of t.permissions) {
    const live = (await getPermissionRepository().listGrants([membershipId])).some((g) => g.permission === permission && isLive(g));
    if (live) continue;
    const p = await prepareChange(s, { membershipId, permission, op: "grant" });
    if (await applyChange(s, p, req, new Date(), { template })) n++;
  }
  await getStaffRepository().updateMembership(membershipId, { template });
  return n;
}

const SYSTEM = buildActorSnapshot({ role: "system", name: "Sistema DoctoresRD" });
/** Scheduled sweep: expired grants are closed, staff and supervisor are told. can() never waits for it. */
export async function sweepExpiredGrants(now = new Date()): Promise<number> {
  const r = getPermissionRepository();
  let n = 0;
  for (const g of await r.dueExpired(now, 100)) {
    await r.updateGrant(g.id, { revokedAt: g.expiresAt ?? now, revokedByType: "system", revokedById: "system", revokedReason: "expired" });
    const m = await getStaffRepository().getMembership(g.membershipId);
    if (!m) continue;
    n++;
    await audit.log({ chainKey: chainKeyOf(m.ownerType, m.ownerId), actor: SYSTEM, action: "staff.permission_expired", object: `membership:${m.id}`, after: { permission: g.permission, grant: g.id, targetStaffUserId: m.staffUserId } });
    if (m.status !== "revocado") await tellStaff(m, `Venció tu permiso: ${PERM_NAME(g.permission)}.`);
    const u = await getStaffRepository().getUser(m.staffUserId);
    await notify({ recipientType: m.ownerType, recipientId: m.ownerId, type: "staff.permission_expired_owner", payload: { text: `Venció el permiso "${PERM_NAME(g.permission)}" de ${u ? fullName(u) : "un auxiliar"}.` }, email: true });
  }
  return n;
}
