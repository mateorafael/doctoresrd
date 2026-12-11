/**
 * Auxiliares B3 — HTTP routes for delegable permissions.
 *  - ownerPermissionsRouter: mounted in /auxiliares (professional bearer; owner = supervisor).
 *  - staffPermissionsRouter: mounted in the staff portal "ready" router (drd_staff cookie + CSRF).
 * Every decision goes through can()/prepareChange(), which read the repository on each request.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { audit, getAuditRepository } from "../audit";
import { actorFromAuth, can, ownChainKey, type Actor } from "../can";
import { getNotificationRepository, notify, renderNotification } from "../notifications";
import { requestAction, requesterFromSupervisor } from "../approvals/service";
import { PERMISSION_CHANGES } from "../approvals/permissionActions";
import { issueOwnerReauth, ownerPasswordOk, OWNER_REAUTH_SECONDS, ownerReauthFresh } from "../reauth";
import { rateLimitByAccount } from "../security";
import { newId } from "../staff/crypto";
import { chainKeyOf, cleanText, fullName, staffSnapshot } from "../staff/service";
import { getStaffRepository, type MembershipRow, type OwnerType } from "../staff/store";
import { checkSecondFactor, ready } from "../staff/portal";
import { getPermission, listPermissions, TEMPLATES } from "./registry";
import { applyChange, applyTemplate, effectiveGrants, isLive, PermError, prepareChange, REAUTH_MS, type GrantChange, type Supervisor, modeOf } from "./service";
import { getPermissionRepository, type GrantRow } from "./store";

/** Wraps an async handler so rejections reach Express' error handler. */
const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch((e) => (e instanceof PermError ? res.status(e.status).json({ error: e.message, code: e.code }) : next(e)));
};
/** 403 with a Spanish message. */
const forbid = (res: Response, error = "No tienes permiso para esta acción.") => res.status(403).json({ error, code: "FORBIDDEN" });
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_BULK = 200;
/** Current staff repository. */
const sRepo = () => getStaffRepository();
/** Current permission repository. */
const pRepo = () => getPermissionRepository();

/** Escapes one CSV cell and neutralizes spreadsheet formulas (=, +, -, @). */
const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};
/** Sends rows as a downloadable UTF-8 CSV file. */
const sendCsv = (res: Response, name: string, head: string[], rows: unknown[][]) => {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
  res.setHeader("Cache-Control", "no-store");
  res.send("\uFEFF" + [head.join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\r\n"));
};
/** Public view of the permission registry (names, risk levels, groups). */
const registryView = () => ({
  permissions: listPermissions().map((p) => ({ key: p.key, name: p.name, description: p.description, category: p.category, risk: p.risk, ownerOnlyGrant: Boolean(p.ownerOnlyGrant) })),
  templates: Object.entries(TEMPLATES).map(([key, t]) => ({ key, name: t.name, permissions: t.permissions })),
});

// ---------- supervisors ----------
async function ownerSupervisor(req: Request, res: Response): Promise<Supervisor | null> {
  const a = actorFromAuth(req.auth);
  if (!a || !(await can(a, "staff.manage", { chainKey: ownChainKey(a) }))) return void forbid(res), null;
  const { snapshotFor } = await import("../routes");
  return { type: "owner", ownerType: (a.kind === "doctor" ? "doctor" : a.role) as OwnerType, ownerId: a.id, snapshot: snapshotFor(a), reauthFresh: ownerReauthFresh(req, a) };
}
/** True when the staff member confirmed their password within the reauth window. */
const staffReauthFresh = (req: Request) => {
  const at = req.staff!.session.reauthAt;
  return !!at && Date.now() - new Date(at).getTime() <= REAUTH_MS;
};
/** Resolves the staff member as a supervisor (needs the team-management permission). */
async function staffSupervisor(req: Request, res: Response): Promise<Supervisor | null> {
  const { user, membership: m } = req.staff!;
  const chainKey = chainKeyOf(m!.ownerType, m!.ownerId);
  const actor = { kind: "staff" as const, id: user.id, membershipId: m!.id };
  const direct = await can(actor, "gestionar_auxiliares", { chainKey });
  // B6: "con aprobación del profesional" — may view and REQUEST changes; nothing applies until approved.
  if (!direct && !(await can(actor, "gestionar_auxiliares", { chainKey, viaApproval: true }))) return void forbid(res, "No tienes permiso para gestionar auxiliares."), null;
  return { type: "staff", ownerType: m!.ownerType, ownerId: m!.ownerId, membership: m!, snapshot: staffSnapshot(user, m!), reauthFresh: staffReauthFresh(req), ...(direct ? {} : { approval: true }) };
}
type Resolve = (req: Request, res: Response) => Promise<Supervisor | null>;

// ---------- shared handlers ----------
async function teamMemberships(s: Supervisor): Promise<MembershipRow[]> {
  return (await sRepo().listMemberships({ ownerType: s.ownerType, ownerId: s.ownerId })).filter((m) => m.kind === "auxiliar");
}
type Cell = { state: "concedido" | "con_vencimiento" | "pendiente"; expiresAt?: Date | null; professionalIds?: string[]; mode?: string };
/** Builds the team × permission matrix the supervisor may see and change. */
async function buildMatrix(s: Supervisor, now = new Date()) {
  const ms = await teamMemberships(s);
  const ids = ms.map((m) => m.id);
  const grants = ids.length ? await pRepo().listGrants(ids) : [];
  const reqs = ids.length ? (await pRepo().listRequests(ids)).filter((r) => r.status === "pendiente") : [];
  const rows = [];
  for (const m of ms) {
    const u = await sRepo().getUser(m.staffUserId);
    const cells: Record<string, Cell> = {};
    if (m.status === "activo" || m.status === "invitado")
      for (const g of grants.filter((g) => g.membershipId === m.id && isLive(g, now)))
        cells[g.permission] = { state: g.expiresAt ? "con_vencimiento" : "concedido", expiresAt: g.expiresAt, professionalIds: g.professionalIds, mode: modeOf(g) };
    for (const r of reqs.filter((r) => r.membershipId === m.id)) if (!cells[r.permission]) cells[r.permission] = { state: "pendiente" };
    rows.push({ membershipId: m.id, status: m.status, title: u?.title ?? "", name: u ? fullName(u) : "", template: m.template, self: s.type === "staff" && s.membership.id === m.id, cells });
  }
  return { ...registryView(), rows };
}

/** Validates the body into grant/revoke changes. */
function parseChanges(body: unknown): GrantChange[] {
  const list = (body as { changes?: unknown })?.changes;
  if (!Array.isArray(list) || !list.length || list.length > MAX_BULK) throw new PermError(400, "VALIDATION_ERROR", `Envía entre 1 y ${MAX_BULK} cambios.`);
  return list.map((c) => {
    const o = (c ?? {}) as Record<string, unknown>;
    if (typeof o.membershipId !== "string" || typeof o.permission !== "string" || (o.op !== "grant" && o.op !== "revoke")) throw new PermError(400, "VALIDATION_ERROR", "Cambio inválido.");
    if (o.expiresAt !== undefined && o.expiresAt !== null && typeof o.expiresAt !== "string") throw new PermError(400, "VALIDATION_ERROR", "Vencimiento inválido.");
    if (o.professionalIds !== undefined && (!Array.isArray(o.professionalIds) || o.professionalIds.length > 50)) throw new PermError(400, "VALIDATION_ERROR", "Alcance inválido.");
    if (o.mode !== undefined && typeof o.mode !== "string") throw new PermError(400, "VALIDATION_ERROR", "Modo inválido.");
    return { membershipId: o.membershipId, permission: o.permission, op: o.op, expiresAt: (o.expiresAt as string | null) ?? null, professionalIds: o.professionalIds as string[] | undefined, mode: o.mode as string | undefined };
  });
}

/** Mounts the supervisor endpoints (matrix, changes, history) under a prefix. */
function mountSupervisor(r: Router, prefix: string, resolve: Resolve) {
  r.get(`${prefix}/permissions/matrix`, wrap(async (req, res) => {
    const s = await resolve(req, res);
    if (s) res.json(await buildMatrix(s));
  }));
  r.get(`${prefix}/permissions/matrix.csv`, wrap(async (req, res) => {
    const s = await resolve(req, res);
    if (!s) return;
    const mx = await buildMatrix(s);
    const keys = mx.permissions.map((p) => p.key);
    await audit.log({ chainKey: chainKeyOf(s.ownerType, s.ownerId), actor: s.snapshot, action: "staff.permissions_exported", after: { rows: mx.rows.length }, req });
    sendCsv(res, "matriz-de-poderes.csv", ["auxiliar", "estado", ...keys], mx.rows.map((row) => [`${row.title} ${row.name}`.trim(), row.status, ...keys.map((k) => { const c = row.cells[k]; return !c ? "" : c.state === "con_vencimiento" ? `vence ${new Date(c.expiresAt!).toISOString()}` : c.state; })]));
  }));
  r.post(`${prefix}/permissions/bulk`, wrap(async (req, res) => {
    const s = await resolve(req, res);
    if (!s) return;
    const changes = parseChanges(req.body);
    if (s.type === "staff" && s.approval) {
      const row = await requestAction(requesterFromSupervisor(s, req.staff!.user), PERMISSION_CHANGES, { changes }, req);
      return res.status(202).json({ ok: true, pending: true, requestId: row.id, expiresAt: row.expiresAt });
    }
    const now = new Date();
    const prepared = [];
    for (const c of changes) prepared.push(await prepareChange(s, c, now)); // all-or-nothing validation
    let applied = 0;
    for (const p of prepared) if (await applyChange(s, p, req, now)) applied++;
    res.json({ ok: true, applied });
  }));
  r.post(`${prefix}/staff/:id/template`, wrap(async (req, res) => {
    const s = await resolve(req, res);
    if (!s) return;
    if (s.type === "staff" && s.approval) throw new PermError(403, "APPROVAL_REQUIRED", "Tu permiso requiere aprobación: haz el cambio desde la matriz para enviarlo al profesional.");
    const t = req.body?.template;
    if (typeof t !== "string" || !TEMPLATES[t]) throw new PermError(400, "VALIDATION_ERROR", "Plantilla inválida.");
    res.json({ ok: true, granted: await applyTemplate(s, req.params.id, t, req) });
  }));
  r.get(`${prefix}/staff/:id/permissions/history`, wrap(async (req, res) => {
    const s = await resolve(req, res);
    if (!s) return;
    const m = ID.test(req.params.id) ? await sRepo().getMembership(req.params.id) : null;
    if (!m || m.ownerType !== s.ownerType || m.ownerId !== s.ownerId) return res.status(404).json({ error: "No encontrado.", code: "NOT_FOUND" });
    const now = new Date();
    const items = (await pRepo().listGrants([m.id])).map((g) => histItem(g, now));
    const requests = (await pRepo().listRequests([m.id])).map((x) => ({ id: x.id, permission: x.permission, status: x.status, createdAt: x.createdAt, resolvedAt: x.resolvedAt }));
    res.json({ items: items.reverse(), requests: requests.reverse() });
  }));
  r.get(`${prefix}/access-requests`, wrap(async (req, res) => {
    const s = await resolve(req, res);
    if (!s) return;
    const ms = await teamMemberships(s);
    const reqs = ms.length ? (await pRepo().listRequests(ms.map((m) => m.id))).filter((x) => x.status === "pendiente") : [];
    const items = [];
    for (const x of reqs) {
      const m = ms.find((mm) => mm.id === x.membershipId)!;
      const u = await sRepo().getUser(m.staffUserId);
      items.push({ id: x.id, membershipId: m.id, name: u ? `${u.title} ${fullName(u)}` : "", permission: x.permission, permissionName: getPermission(x.permission)?.name ?? x.permission, risk: getPermission(x.permission)?.risk, reason: x.reason, createdAt: x.createdAt });
    }
    res.json({ items });
  }));
  r.post(`${prefix}/access-requests/:id/:decision(approve|reject)`, wrap(async (req, res) => {
    const s = await resolve(req, res);
    if (!s) return;
    const x = ID.test(req.params.id) ? await pRepo().getRequest(req.params.id) : null;
    const m = x ? await sRepo().getMembership(x.membershipId) : null;
    if (!x || !m || m.ownerType !== s.ownerType || m.ownerId !== s.ownerId) return res.status(404).json({ error: "No encontrado.", code: "NOT_FOUND" });
    if (s.type === "staff" && s.approval) throw new PermError(403, "APPROVAL_REQUIRED", "Tu permiso requiere aprobación: haz el cambio desde la matriz para enviarlo al profesional.");
    if (x.status !== "pendiente") return res.status(409).json({ error: "La solicitud ya fue resuelta.", code: "INVALID_STATE" });
    const approve = req.params.decision === "approve";
    let grantId: string | null = null;
    const now = new Date();
    if (approve) {
      const exp = req.body?.expiresAt;
      if (exp !== undefined && exp !== null && typeof exp !== "string") throw new PermError(400, "VALIDATION_ERROR", "Vencimiento inválido.");
      const p = await prepareChange(s, { membershipId: m.id, permission: x.permission, op: "grant", expiresAt: exp ?? null }, now);
      grantId = (await applyChange(s, p, req, now, { accessRequest: x.id }))?.id ?? null;
    } else if (s.type === "staff" && m.id === s.membership.id) throw new PermError(403, "FORBIDDEN", "No puedes resolver tu propia solicitud.");
    await pRepo().updateRequest(x.id, { status: approve ? "aprobada" : "rechazada", resolvedAt: now, resolvedByType: s.type, resolvedById: s.snapshot.userId ?? s.ownerId, grantId });
    const u = await sRepo().getUser(m.staffUserId);
    // Both actors: the resolver is the event actor; the requester is recorded by id + frozen display name.
    await audit.log({ chainKey: chainKeyOf(s.ownerType, s.ownerId), actor: s.snapshot, action: approve ? "staff.access_request_approved" : "staff.access_request_rejected", object: `access_request:${x.id}`, after: { permission: x.permission, requesterStaffUserId: m.staffUserId, requesterMembershipId: m.id, requester: u ? staffSnapshot(u, m).display : null, grant: grantId }, req });
    await notify({ recipientType: "staff", recipientId: m.id, type: "staff.access_resolved", payload: { text: `Tu solicitud de "${getPermission(x.permission)?.name ?? x.permission}" fue ${approve ? "aprobada" : "rechazada"}.` } });
    res.json({ ok: true, status: approve ? "aprobada" : "rechazada" });
  }));
}
/** One history entry of a grant (who, when, until when, revoked). */
const histItem = (g: GrantRow, now: Date) => ({
  id: g.id, permission: g.permission, permissionName: getPermission(g.permission)?.name ?? g.permission, professionalIds: g.professionalIds, mode: g.mode,
  expiresAt: g.expiresAt, grantedAt: g.grantedAt, grantedByType: g.grantedByType, revokedAt: g.revokedAt ?? (g.expiresAt && new Date(g.expiresAt) <= now ? g.expiresAt : null),
  revokedReason: g.revokedReason ?? (g.expiresAt && new Date(g.expiresAt) <= now ? "expired" : null), live: isLive(g, now),
});

// ---------- owner router ----------
export const ownerPermissionsRouter = Router();
const reauthLimiter = rateLimitByAccount({ name: "aux_reauth", limit: 5, windowMs: 15 * 60_000, key: (req) => (req.auth ? `${req.auth.role}:${req.auth.sub}` : null), message: "Demasiados intentos. Intenta más tarde." });
/** Owner password re-prompt; returns a short-lived token sent back in X-DRD-Reauth. */
ownerPermissionsRouter.post("/reauth", reauthLimiter, wrap(async (req, res) => {
  const a = actorFromAuth(req.auth) as Actor | null;
  if (!a) return forbid(res);
  if (!(await ownerPasswordOk(a, req.body?.password))) return res.status(401).json({ error: "La contraseña no es correcta.", code: "REAUTH_FAILED" });
  const { snapshotFor } = await import("../routes");
  await audit.log({ chainKey: ownChainKey(a), actor: snapshotFor(a), action: "owner.reauthenticated", req });
  res.json({ reauthToken: issueOwnerReauth(a), expiresIn: OWNER_REAUTH_SECONDS });
}));
/** Permission catalog (names and risk levels). */
ownerPermissionsRouter.get("/permissions/registry", wrap(async (req, res) => {
  if (await ownerSupervisor(req, res)) res.json(registryView());
}));
mountSupervisor(ownerPermissionsRouter, "", ownerSupervisor);

// ---------- staff router (inside the portal "ready" router) ----------
const staffPermissionsRouter = Router();
/** Staff actor for the logged-in auxiliar. */
const staffActor = (req: Request) => ({ kind: "staff" as const, id: req.staff!.user.id, membershipId: req.staff!.membership!.id });
/** Audit chain of the auxiliar's current entity. */
const staffChain = (req: Request) => chainKeyOf(req.staff!.membership!.ownerType, req.staff!.membership!.ownerId);

/** Staff password (and TOTP if enabled) re-prompt. */
staffPermissionsRouter.post("/reauth", wrap(async (req, res) => {
  const { user, session, membership } = req.staff!;
  const pw = req.body?.password;
  const ok = typeof pw === "string" && !!user.passwordHash && (await bcrypt.compare(pw.slice(0, 200), user.passwordHash)) && (!user.totpEnabledAt || (await checkSecondFactor(user, req.body?.code)));
  if (!ok) return res.status(401).json({ error: "La contraseña o el código no son correctos.", code: "REAUTH_FAILED" });
  await sRepo().updateSession(session.id, { reauthAt: new Date() });
  await audit.log({ chainKey: staffChain(req), actor: staffSnapshot(user, membership), action: "staff.reauthenticated", req });
  res.json({ ok: true, validSeconds: REAUTH_MS / 1000 });
}));
/** Auxiliar: their own live permissions in the current entity. */
staffPermissionsRouter.get("/permissions", wrap(async (req, res) => {
  const m = req.staff!.membership!;
  const now = new Date();
  const mine = await effectiveGrants(m.id, now);
  const reqs = await pRepo().listRequests([m.id]);
  res.json({
    ...registryView(),
    granted: mine.map((g) => ({ permission: g.permission, expiresAt: g.expiresAt, professionalIds: g.professionalIds, mode: modeOf(g) })),
    requests: reqs.slice(-20).reverse().map((x) => ({ id: x.id, permission: x.permission, status: x.status, createdAt: x.createdAt, resolvedAt: x.resolvedAt })),
  });
}));
const REQ_PER_DAY = 5;
/** Auxiliar asks the professional for a permission (creates an access request). */
staffPermissionsRouter.post("/access-requests", wrap(async (req, res) => {
  const { user, membership: m } = req.staff!;
  const def = typeof req.body?.permission === "string" ? getPermission(req.body.permission) : undefined;
  if (!def) return res.status(400).json({ error: "Permiso desconocido.", code: "VALIDATION_ERROR" });
  const reason = cleanText(req.body?.reason, 300);
  if (!reason) return res.status(400).json({ error: "Escribe el motivo (máximo 300 caracteres).", code: "VALIDATION_ERROR" });
  const mine = await pRepo().listRequests([m!.id]);
  if (mine.some((x) => x.status === "pendiente" && x.permission === def.key)) return res.status(409).json({ error: "Ya tienes una solicitud pendiente para ese permiso.", code: "ALREADY_PENDING" });
  if (mine.filter((x) => Date.now() - new Date(x.createdAt).getTime() < 86_400_000).length >= REQ_PER_DAY) return res.status(429).json({ error: "Llegaste al límite de solicitudes de hoy.", code: "RATE_LIMITED" });
  if ((await effectiveGrants(m!.id)).some((g) => g.permission === def.key)) return res.status(409).json({ error: "Ya tienes ese permiso.", code: "ALREADY_GRANTED" });
  const id = newId("ar");
  await pRepo().createRequest({ id, membershipId: m!.id, permission: def.key, reason, status: "pendiente", createdAt: new Date(), resolvedAt: null, resolvedByType: null, resolvedById: null, grantId: null });
  // The free-text reason stays in the request row; the audit only has ids and the permission key.
  await audit.log({ chainKey: staffChain(req), actor: staffSnapshot(user, m), action: "staff.access_requested", object: `access_request:${id}`, after: { permission: def.key }, req });
  await notify({ recipientType: m!.ownerType, recipientId: m!.ownerId, type: "staff.access_requested", payload: { text: `${staffSnapshot(user, m).display} solicita el permiso "${def.name}".` }, email: true });
  res.status(201).json({ ok: true, id });
}));
/** Auxiliar: their notifications. */
staffPermissionsRouter.get("/notifications", wrap(async (req, res) => {
  const m = req.staff!.membership!;
  const r = await getNotificationRepository().list("staff", m.id, 0, 30);
  res.json({ items: r.items.map((n) => ({ id: n.id, type: n.type, title: renderNotification(n).title, readAt: n.readAt, createdAt: n.createdAt })), unread: r.unread });
}));

/** Reports: ver_reportes / descargar_reportes over the owner's own chain only. */
staffPermissionsRouter.get("/reports/audit", wrap(async (req, res) => {
  if (!(await can(staffActor(req), "ver_reportes", { chainKey: staffChain(req) }))) return denyWithRequest(res, "ver_reportes");
  const page = Math.max(1, Math.min(10_000, Number.parseInt(String(req.query.page ?? "1"), 10) || 1));
  const { items, total } = await getAuditRepository().search({ chainKey: staffChain(req) }, (page - 1) * 50, 50);
  res.json({ items: items.map((r) => ({ id: r.id, seq: r.seq, createdAt: r.createdAt, actor: r.actorDisplay, action: r.action, object: r.object })), total, page });
}));
/** Supervisor: audit log export as CSV. */
staffPermissionsRouter.get("/reports/audit.csv", wrap(async (req, res) => {
  if (!(await can(staffActor(req), "descargar_reportes", { chainKey: staffChain(req) }))) return denyWithRequest(res, "descargar_reportes");
  const { items } = await getAuditRepository().search({ chainKey: staffChain(req) }, 0, 10_000);
  await audit.log({ chainKey: staffChain(req), actor: staffSnapshot(req.staff!.user, req.staff!.membership), action: "audit.exported", after: { rows: items.length }, req });
  sendCsv(res, "bitacora.csv", ["fecha_utc", "seq", "actor", "accion", "objeto"], items.map((r) => [r.createdAt, r.seq, r.actorDisplay, r.action, r.object]));
}));
/** 403 that also tells the UI which permission to request. */
function denyWithRequest(res: Response, permission: string) {
  res.status(403).json({ error: `No tienes el permiso "${getPermission(permission)?.name}". Puedes solicitar acceso a tu supervisor.`, code: "PERMISSION_REQUIRED", permission, canRequest: true });
}
mountSupervisor(staffPermissionsRouter, "/team", staffSupervisor);
ready.use(staffPermissionsRouter);
