/**
 * Auxiliares B6 — the critical action "change team permissions" (gestionar_auxiliares) as an
 * approvable action. Same rules as the direct path: prepareChange() with the requester as
 * supervisor (ceiling rule included); executed with applyChange() as the requester.
 */
import { applyChange, isLive, modeOf, PermError, prepareChange, type GrantChange, type Supervisor } from "../permissions/service";
import { getPermission } from "../permissions/registry";
import { getPermissionRepository } from "../permissions/store";
import { fullName, staffSnapshot } from "../staff/service";
import { getStaffRepository } from "../staff/store";
import { registerApprovableAction, type RequesterCtx } from "./service";

/** Approvable action type: a staff member asks the professional to change someone's permissions. */
export const PERMISSION_CHANGES = "permissions.change";
const MAX = 200;

/** The staff requester acting as supervisor of the change, scoped to its owner entity. */
const supervisorOf = (c: RequesterCtx): Supervisor => ({ type: "staff", ownerType: c.ownerType, ownerId: c.ownerId, membership: c.membership, snapshot: staffSnapshot(c.user, c.membership), reauthFresh: c.reauthFresh });

/** Validates an action payload into a list of grant/revoke changes (throws on bad input). */
function normalize(payload: unknown): GrantChange[] {
  const list = (payload as { changes?: unknown })?.changes;
  if (!Array.isArray(list) || !list.length || list.length > MAX) throw new PermError(400, "VALIDATION_ERROR", `Envía entre 1 y ${MAX} cambios.`);
  return list.map((c) => {
    const o = (c ?? {}) as Record<string, unknown>;
    if (typeof o.membershipId !== "string" || typeof o.permission !== "string" || (o.op !== "grant" && o.op !== "revoke")) throw new PermError(400, "VALIDATION_ERROR", "Cambio inválido.");
    const exp = o.expiresAt === undefined || o.expiresAt === null || o.expiresAt === "" ? null : typeof o.expiresAt === "string" && !Number.isNaN(+new Date(o.expiresAt)) ? new Date(o.expiresAt).toISOString() : "x";
    if (exp === "x") throw new PermError(400, "VALIDATION_ERROR", "Vencimiento inválido.");
    if (o.professionalIds !== undefined && (!Array.isArray(o.professionalIds) || o.professionalIds.length > 50 || !o.professionalIds.every((p) => typeof p === "string"))) throw new PermError(400, "VALIDATION_ERROR", "Alcance inválido.");
    if (o.mode !== undefined && o.mode !== null && typeof o.mode !== "string") throw new PermError(400, "VALIDATION_ERROR", "Modo inválido.");
    return {
      membershipId: o.membershipId, permission: o.permission, op: o.op,
      expiresAt: o.op === "grant" ? exp : null,
      professionalIds: o.op === "grant" ? [...new Set((o.professionalIds as string[] | undefined) ?? [])].sort() : [],
      mode: o.op === "grant" ? ((o.mode as string | undefined) || "directo") : "directo",
    };
  });
}

registerApprovableAction({
  type: PERMISSION_CHANGES,
  permission: "gestionar_auxiliares",
  label: "cambios de permisos del equipo",
  async validate(ctx, payload) {
    const changes = normalize(payload);
    const s = supervisorOf(ctx);
    for (const c of changes) await prepareChange(s, c); // all-or-nothing, same rules as directo
    return { changes };
  },
  async stateOf(ctx, payload) {
    const ids = [...new Set(((payload.changes as GrantChange[]) ?? []).map((c) => c.membershipId)), ctx.membership.id].sort();
    const now = new Date();
    const out = [];
    for (const id of ids) {
      const m = await getStaffRepository().getMembership(id);
      const grants = (await getPermissionRepository().listGrants([id])).filter((g) => isLive(g, now)).map((g) => ({ id: g.id, p: g.permission, mode: modeOf(g), exp: g.expiresAt ? new Date(g.expiresAt).toISOString() : null, scope: [...g.professionalIds].sort() })).sort((a, b) => (a.id < b.id ? -1 : 1));
      out.push({ id, status: m?.status ?? null, grants });
    }
    return out;
  },
  async describe(_ctx, payload) {
    const lines: string[] = [];
    for (const c of (payload.changes as GrantChange[]) ?? []) {
      const m = await getStaffRepository().getMembership(c.membershipId);
      const u = m ? await getStaffRepository().getUser(m.staffUserId) : null;
      const who = u ? `${u.title} ${fullName(u)}`.trim() : "auxiliar";
      const name = getPermission(c.permission)?.name ?? c.permission;
      lines.push(c.op === "grant" ? `Otorgar "${name}" a ${who}${c.mode === "con_aprobacion" ? " (con aprobación)" : ""}${c.expiresAt ? `, vence ${c.expiresAt.slice(0, 10)}` : ""}` : `Quitar "${name}" a ${who}`);
    }
    return lines;
  },
  async execute(ctx, payload, meta) {
    const s = supervisorOf(ctx);
    const now = new Date();
    const prepared = [];
    for (const c of payload.changes as GrantChange[]) prepared.push(await prepareChange(s, c, now));
    for (const p of prepared) await applyChange(s, p, meta.req, now, { approvalRequest: meta.requestId, approvedBy: meta.approvedBy });
  },
});

