/**
 * Auxiliares B6 — critical actions "con aprobación del profesional".
 * A staff member whose critical grant is in mode "con_aprobacion" can only REQUEST the action:
 * its exact payload + sha256 (and a hash of the affected state) are frozen in a queue row; a
 * professional signer of the same entity approves it with fresh re-authentication, and only then
 * it runs exactly as requested. Altered payload or changed state → refused. 72 h expiry.
 * Generic: other modules call registerApprovableAction() for their own critical actions.
 */
import type { Request } from "express";
import { audit, buildActorSnapshot, type ActorSnapshot } from "../audit";
import { can, ownChainKey, type Actor, type StaffActor } from "../can";
import { canonicalJson, sha256Hex } from "../canonical";
import { notify, registerNotificationType } from "../notifications";
import { getPermission } from "../permissions/registry";
import { PermError, type Supervisor } from "../permissions/service";
import { newId } from "../staff/crypto";
import { chainKeyOf, staffSnapshot } from "../staff/service";
import { getStaffRepository, type MembershipRow, type OwnerType, type StaffUserRow } from "../staff/store";
import { getSigningRepository } from "../signing/store";
import { moduleLogger } from "../../observability/logger";
import { getApprovalRepository, type ActionRequestRow, type ActionStatus } from "./store";

const log = moduleLogger("aux-approvals");
const APPROVAL_TTL_MS = 72 * 3_600_000;

for (const [type, title] of [["staff.action_requested", "Acción pendiente de tu aprobación"], ["staff.action_resolved", "Respuesta a una acción que solicitaste"]] as const)
  registerNotificationType(type, (p) => {
    const text = typeof p.text === "string" ? p.text.slice(0, 300) : title;
    return { title: text, subject: `DoctoresRD: ${title.toLowerCase()}`, text: `${text}\n\nEste es un mensaje automático de DoctoresRD. No respondas a este correo.` };
  });

/** Requester context: the staff member, inside one membership of one entity. */
export type RequesterCtx = { ownerType: OwnerType; ownerId: string; membership: MembershipRow; user: StaffUserRow; /** request: the staff session; approval: the approver re-authenticated */ reauthFresh: boolean };
type ActionDef = {
  type: string;
  /** The critical permission whose "con_aprobacion" grant allows requesting it. */
  permission: string;
  /** Short Spanish label (no personal data). */
  label: string;
  /** Validates (throws PermError) and returns the normalized payload that will be frozen. */
  validate(ctx: RequesterCtx, payload: unknown, req?: Request): Promise<Record<string, unknown>>;
  /** Snapshot of the state the action depends on; any change between request and approval refuses it. */
  stateOf(ctx: RequesterCtx, payload: Record<string, unknown>): Promise<unknown>;
  /** Human-readable lines for the approver (staff names and permission names only, never patient data). */
  describe(ctx: RequesterCtx, payload: Record<string, unknown>): Promise<string[]>;
  /** Runs the action exactly as requested, as the requester. */
  execute(ctx: RequesterCtx, payload: Record<string, unknown>, meta: { requestId: string; approvedBy: string; req?: Request }): Promise<void>;
};
const actions = new Map<string, ActionDef>();
/** Registers an action type that can wait for approval (called once per type at module load). */
export function registerApprovableAction(def: ActionDef): void {
  if (actions.has(def.type)) throw new Error(`acción duplicada: ${def.type}`);
  if (getPermission(def.permission)?.risk !== "critico") throw new Error(`solo permisos críticos: ${def.permission}`);
  actions.set(def.type, def);
}
/** Looks up a registered approvable action by type. */
export const getApprovableAction = (t: string) => actions.get(t);

/** Stable hash of a payload, so an approved request cannot be altered before it runs. */
const hashOf = (v: unknown) => sha256Hex(canonicalJson(v));
/** Current approval repository (memory in tests/demo, Postgres in production). */
const repo = () => getApprovalRepository();
class ApprovalError extends PermError {}
/** Shorthand for an ApprovalError with HTTP status, code and Spanish message. */
const err = (status: number, code: string, msg: string) => new ApprovalError(status, code, msg);

/** Requester context for a staff supervisor and its staff user row. */
export function requesterFromSupervisor(s: Extract<Supervisor, { type: "staff" }>, user: StaffUserRow): RequesterCtx {
  return { ownerType: s.ownerType, ownerId: s.ownerId, membership: s.membership, user, reauthFresh: s.reauthFresh };
}
/** Rebuilds the requester's context from a stored request (null if they left the team). */
async function requesterOf(row: ActionRequestRow): Promise<RequesterCtx | null> {
  const m = await getStaffRepository().getMembership(row.membershipId);
  const u = m ? await getStaffRepository().getUser(m.staffUserId) : null;
  if (!m || !u || m.ownerType !== row.ownerType || m.ownerId !== row.ownerId) return null;
  return { ownerType: m.ownerType, ownerId: m.ownerId, membership: m, user: u, reauthFresh: true };
}
/** Staff actor used for permission checks on the requester's behalf. */
const staffActorOf = (c: RequesterCtx): StaffActor => ({ kind: "staff", id: c.user.id, membershipId: c.membership.id });

/** Staff side: freeze the request. Returns the created row. */
export async function requestAction(ctx: RequesterCtx, type: string, payload: unknown, req?: Request, now = new Date()): Promise<ActionRequestRow> {
  const def = actions.get(type);
  if (!def) throw err(400, "VALIDATION_ERROR", "Acción desconocida.");
  const chainKey = chainKeyOf(ctx.ownerType, ctx.ownerId);
  if (!(await can(staffActorOf(ctx), def.permission, { chainKey, viaApproval: true }))) throw err(403, "FORBIDDEN", "No tienes permiso para solicitar esta acción.");
  const frozen = await def.validate(ctx, payload, req);
  const row: ActionRequestRow = {
    id: newId("xa"), membershipId: ctx.membership.id, ownerType: ctx.ownerType, ownerId: ctx.ownerId, permission: def.permission, actionType: type,
    payload: frozen, payloadHash: hashOf(frozen), stateHash: hashOf(await def.stateOf(ctx, frozen)), status: "pendiente",
    createdAt: now, expiresAt: new Date(+now + APPROVAL_TTL_MS), resolvedAt: null, resolvedByType: null, resolvedById: null, resultCode: null,
  };
  await repo().create(row);
  const snap = staffSnapshot(ctx.user, ctx.membership);
  await audit.log({ chainKey, actor: snap, action: "action.requested", object: `action_request:${row.id}`, after: { actionType: type, permission: def.permission, payloadHash: row.payloadHash, expiresAt: row.expiresAt }, req });
  await notifyApprovers(ctx.ownerType, ctx.ownerId, `${snap.display} solicita tu aprobación: ${def.label}.`);
  await notify({ recipientType: "staff", recipientId: ctx.membership.id, type: "staff.action_resolved", payload: { text: `Tu solicitud "${def.label}" quedó en espera de aprobación del profesional (72 horas).` } });
  return row;
}

/** In-app + email to every professional signer of the entity (owner account and verified staff signers). */
async function notifyApprovers(ownerType: string, ownerId: string, text: string) {
  await notify({ recipientType: ownerType as OwnerType, recipientId: ownerId, type: "staff.action_requested", payload: { text }, email: true });
  if (ownerType === "doctor") return;
  for (const s of await getSigningRepository().listSigners({ ownerType, ownerId, status: "verificado" }))
    if (s.membershipId) await notify({ recipientType: "staff", recipientId: s.membershipId, type: "staff.action_requested", payload: { text }, email: true });
}
/** Sends the requester an in-app notification about their request. */
async function tellRequester(row: ActionRequestRow, text: string) {
  await notify({ recipientType: "staff", recipientId: row.membershipId, type: "staff.action_resolved", payload: { text }, email: true });
}

/** Approver: a professional signer (doctor, owner-signer, or staff "firmante") of the request's entity. */
export type Approver = { principal: Actor | StaffActor; snapshot: ActorSnapshot; ref: string; reauthFresh: boolean; req?: Request };

/** Loads a request the approver may act on (same entity, still pending, not expired). */
async function loadFor(a: Approver, id: string, now: Date): Promise<{ row: ActionRequestRow; chainKey: string }> {
  const row = /^[A-Za-z0-9_-]{1,80}$/.test(String(id)) ? await repo().get(id) : null;
  if (!row) throw err(404, "NOT_FOUND", "No encontrado.");
  const chainKey = chainKeyOf(row.ownerType, row.ownerId);
  const requester = await getStaffRepository().getMembership(row.membershipId);
  if (!(await can(a.principal, "action.approve", { chainKey, requesterStaffUserId: requester?.staffUserId ?? "?" }))) {
    // Other entity → 404 (no existence leak); own request / not a signer → 403.
    const mine = a.principal.kind === "staff" ? await getStaffRepository().getMembership(a.principal.membershipId ?? "") : null;
    const own = a.principal.kind === "staff" ? !!mine && chainKeyOf(mine.ownerType, mine.ownerId) === chainKey : ownChainKey(a.principal as Actor) === chainKey;
    if (!own) throw err(404, "NOT_FOUND", "No encontrado.");
    throw err(403, "FORBIDDEN", a.principal.kind === "staff" && requester?.staffUserId === a.principal.id ? "No puedes aprobar tu propia solicitud." : "Solo un profesional firmante puede aprobar acciones.");
  }
  if (row.status === "pendiente" && row.expiresAt <= now) {
    await close(row, "expirada", "EXPIRED", { type: "system", id: "system" }, now);
    throw err(409, "EXPIRED", "La solicitud venció (72 horas) y no se ejecutó.");
  }
  if (row.status !== "pendiente") throw err(409, "INVALID_STATE", "La solicitud ya fue resuelta.");
  return { row, chainKey };
}

const SYSTEM = buildActorSnapshot({ role: "system", name: "Sistema DoctoresRD" });
/** Closes a request with a final status and writes the audit event. */
async function close(row: ActionRequestRow, status: ActionStatus, code: string, by: { type: string; id: string; snapshot?: ActorSnapshot }, now: Date, req?: Request): Promise<boolean> {
  const ok = await repo().resolve(row.id, { status, resolvedAt: now, resolvedByType: by.type, resolvedById: by.id, resultCode: code }, row.status);
  if (!ok) return false;
  const action = { ejecutando: "action.executing", aprobada: "action.approved", rechazada: "action.rejected", expirada: "action.expired", fallida: "action.failed", pendiente: "action.requested" }[status];
  await audit.log({ chainKey: chainKeyOf(row.ownerType, row.ownerId), actor: by.snapshot ?? SYSTEM, action, object: `action_request:${row.id}`, after: { actionType: row.actionType, permission: row.permission, payloadHash: row.payloadHash, requesterMembershipId: row.membershipId, result: code }, req });
  const label = actions.get(row.actionType)?.label ?? "acción";
  const word = { ejecutando: "se está ejecutando", aprobada: "fue aprobada y ejecutada", rechazada: "fue rechazada", expirada: "venció sin aprobación y no se ejecutó", fallida: "no se pudo ejecutar", pendiente: "" }[status];
  await tellRequester(row, `Tu solicitud "${label}" ${word}.`);
  if (status === "expirada") await notify({ recipientType: row.ownerType as OwnerType, recipientId: row.ownerId, type: "staff.action_resolved", payload: { text: `Venció sin aprobación una solicitud de tu equipo: ${label}.` } });
  return true;
}

/** Approve: re-auth, hash match (what the approver saw = what was frozen = what is stored), unchanged state. */
export async function approveAction(a: Approver, id: string, clientHash: unknown, now = new Date()): Promise<{ status: ActionStatus }> {
  const { row } = await loadFor(a, id, now);
  if (!a.reauthFresh) throw err(401, "REAUTH_REQUIRED", "Confirma tu contraseña para aprobar.");
  const by = { type: a.principal.kind, id: a.ref, snapshot: a.snapshot };
  const def = actions.get(row.actionType);
  const ctx = await requesterOf(row);
  if (hashOf(row.payload) !== row.payloadHash || clientHash !== row.payloadHash) {
    await close(row, "rechazada", "ALTERED", by, now, a.req);
    throw err(409, "ACTION_ALTERED", "La acción cambió desde que se solicitó y fue rechazada. El auxiliar debe solicitarla de nuevo.");
  }
  if (!def || !ctx || ctx.membership.status !== "activo" || !(await can(staffActorOf(ctx), row.permission, { chainKey: chainKeyOf(row.ownerType, row.ownerId), viaApproval: true }))) {
    await close(row, "fallida", "REQUESTER_NOT_ENTITLED", by, now, a.req);
    throw err(409, "REQUESTER_NOT_ENTITLED", "Quien la solicitó ya no tiene ese permiso. La acción no se ejecutó.");
  }
  if (hashOf(await def.stateOf(ctx, row.payload)) !== row.stateHash) {
    await close(row, "rechazada", "STATE_CHANGED", by, now, a.req);
    throw err(409, "STATE_CHANGED", "Algo cambió desde que se solicitó (por ejemplo, otros permisos). La acción fue rechazada.");
  }
  try {
    await def.validate(ctx, row.payload); // same rules as when requested; nothing is executed yet
  } catch (e) {
    await close(row, "fallida", e instanceof PermError ? e.code : "INVALID", by, now, a.req);
    throw err(409, "ACTION_INVALID", "La acción ya no es válida y no se ejecutó.");
  }
  // Durable CAS claim: no competing approver/reject/expiry can execute it again.
  // A process crash leaves an explicit executing row for human reconciliation,
  // never an unearned success nor an automatic replay of uncertain side effects.
  if (!(await repo().resolve(row.id, { status: "ejecutando", resolvedAt: null, resolvedByType: by.type, resolvedById: by.id, resultCode: "EXECUTING" })))
    throw err(409, "INVALID_STATE", "La solicitud ya fue resuelta.");
  const executing = { ...row, status: "ejecutando" as const };
  try {
    await def.execute(ctx, row.payload, { requestId: row.id, approvedBy: a.ref, req: a.req });
  } catch (e) {
    log.error({ requestId: row.id, code: e instanceof PermError ? e.code : "ERROR" }, "approved action failed to execute");
    await close(executing, "fallida", e instanceof PermError ? e.code : "EXECUTION_ERROR", by, new Date(), a.req);
    throw err(500, "EXECUTION_ERROR", "No se pudo completar la acción. Revisa el resultado con soporte antes de solicitarla de nuevo.");
  }
  if (!(await close(executing, "aprobada", "EXECUTED", by, new Date(), a.req))) throw err(409, "INVALID_STATE", "El resultado requiere revisión de soporte.");
  return { status: "aprobada" };
}

/** Rejects a pending request and tells the requester. */
export async function rejectAction(a: Approver, id: string, now = new Date()): Promise<{ status: ActionStatus }> {
  const { row } = await loadFor(a, id, now);
  if (!(await close(row, "rechazada", "REJECTED", { type: a.principal.kind, id: a.ref, snapshot: a.snapshot }, now, a.req))) throw err(409, "INVALID_STATE", "La solicitud ya fue resuelta.");
  return { status: "rechazada" };
}

/** Scheduled sweep; approval also checks expiry itself, so an expired request never runs. */
export async function sweepExpiredActions(now = new Date()): Promise<number> {
  let n = 0;
  for (const r of await repo().dueExpired(now, 100)) if (await close(r, "expirada", "EXPIRED", { type: "system", id: "system" }, now)) n++;
  return n;
}

/** Views (no patient data; staff display names and permission names only). */
async function viewOf(row: ActionRequestRow, now = new Date()) {
  const ctx = await requesterOf(row);
  const def = actions.get(row.actionType);
  const expired = row.status === "pendiente" && row.expiresAt <= now;
  return {
    id: row.id, actionType: row.actionType, label: def?.label ?? row.actionType, permission: row.permission, status: expired ? "expirada" : row.status,
    requester: ctx ? staffSnapshot(ctx.user, ctx.membership).display : "", requesterMembershipId: row.membershipId,
    lines: ctx && def ? await def.describe(ctx, row.payload) : [], payloadHash: row.payloadHash,
    createdAt: row.createdAt, expiresAt: row.expiresAt, resolvedAt: row.resolvedAt, resultCode: row.resultCode,
  };
}
/** Requests addressed to an entity (doctor or facility), pending only by default. */
export async function listForEntity(ownerType: string, ownerId: string, onlyPending = true) {
  const now = new Date();
  const rows = await repo().list({ ownerType, ownerId,  });
  return Promise.all(rows.filter((r) => !onlyPending || r.status === "ejecutando" || (r.status === "pendiente" && r.expiresAt > now)).reverse().slice(0, 200).map((r) => viewOf(r, now)));
}
/** Requests created by one team membership (the auxiliar's own view). */
export async function listForRequester(membershipId: string) {
  const rows = await repo().list({ membershipId });
  return Promise.all(rows.reverse().slice(0, 50).map((r) => viewOf(r)));
}
