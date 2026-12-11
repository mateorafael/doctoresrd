/**
 * Owner-side Auxiliares endpoints: audit log (bitácora) views and CSV export,
 * and the professional's notification bell.
 */
import { Router, type Request, type Response } from "express";
import { getFacility } from "../data/accountStore";
import { getDoctor } from "../data/fake";
import { requireRoles } from "../middleware/auth";
import { drDayStart } from "../routes/accessLogViews";
import { audit, buildActorSnapshot, getAuditRepository, type ActorSnapshot, type AuditFilters, type AuditEventRow } from "./audit";
import { actorFromAuth, can, ownChainKey, type Actor } from "./can";
import { getNotificationRepository, renderNotification, type RecipientType } from "./notifications";
import { rateLimitByAccount } from "./security";
import { teamRouter } from "./staff/team";
import { ownerPermissionsRouter } from "./permissions/routes";
import { ownerSigningRouter } from "./signing/routes";
import { ownerApprovalsRouter } from "./approvals/routes";

/** Mounted at /auxiliares ONLY when AUXILIARES_ENABLED (app.ts); otherwise 404 as today. */
export const auxiliaresRouter = Router();
auxiliaresRouter.use(requireRoles("doctor", "pharmacy", "laboratory"));
auxiliaresRouter.use(teamRouter);
auxiliaresRouter.use(ownerPermissionsRouter);
auxiliaresRouter.use(ownerSigningRouter);
auxiliaresRouter.use(ownerApprovalsRouter);

const DAY_MS = 86_400_000;
const PAGE = 50;
const CSV_MAX = 10_000;
const ID = /^[A-Za-z0-9_:.-]{1,120}$/;
const ACTION = /^[a-z0-9_.]{1,80}$/;

/** Audit actor snapshot (name, role, credential) for an owner. */
export function snapshotFor(a: Actor): ActorSnapshot {
  if (a.kind === "doctor") {
    const d = getDoctor(a.id);
    return buildActorSnapshot({ userId: a.id, role: "doctor", name: d?.name ?? "Médico", ownerType: "doctor", ownerId: a.id, ownerName: d?.name ?? null });
  }
  const f = getFacility(a.id);
  return buildActorSnapshot({ userId: a.id, role: a.role, name: f?.name ?? "Entidad", ownerType: a.role, ownerId: a.id, ownerName: f?.name ?? null });
}

/** Owner actor from the session, or a 403 response. */
function actorOf(req: Request, res: Response): Actor | null {
  const a = actorFromAuth(req.auth);
  if (!a) res.status(403).json({ error: "No tienes permiso para esta acción.", code: "FORBIDDEN" });
  return a;
}

/** Validated filters; null = 400 already sent. */
function parseFilters(req: Request, res: Response, chainKey: string): AuditFilters | null {
  const q = req.query;
  const f: AuditFilters = { chainKey };
  for (const [k, re] of [["actorUserId", ID], ["membershipId", ID], ["patientId", ID], ["action", ACTION]] as const) {
    const v = q[k];
    if (v === undefined || v === "") continue;
    if (typeof v !== "string" || !re.test(v)) {
      res.status(400).json({ error: `Filtro inválido: ${k}.`, code: "VALIDATION_ERROR" });
      return null;
    }
    f[k] = v;
  }
  for (const k of ["from", "to"] as const) {
    const v = q[k];
    if (v === undefined || v === "") continue;
    const d = drDayStart(v);
    if (!d) {
      res.status(400).json({ error: "Fecha inválida (usa AAAA-MM-DD).", code: "VALIDATION_ERROR" });
      return null;
    }
    f[k] = k === "to" ? new Date(d.getTime() + DAY_MS) : d;
  }
  return f;
}

/** Audit row as shown to the owner (no internal hash fields). */
function publicRow(r: AuditEventRow) {
  return {
    id: r.id,
    seq: r.seq,
    createdAt: r.createdAt,
    actor: r.actorDisplay,
    actorUserId: r.actorUserId,
    membershipId: r.membershipId,
    action: r.action,
    object: r.object,
    patientId: r.patientId,
    before: r.before,
    after: r.after,
    hash: r.hash,
  };
}

/** Owner: paginated audit log of their entity. */
auxiliaresRouter.get("/audit", async (req, res, next) => {
  try {
    const a = actorOf(req, res);
    if (!a) return;
    const chainKey = ownChainKey(a);
    if (!(await can(a, "audit.view", { chainKey }))) return void res.status(403).json({ error: "No tienes permiso para ver esta bitácora.", code: "FORBIDDEN" });
    const f = parseFilters(req, res, chainKey);
    if (!f) return;
    const page = Math.max(1, Math.min(10_000, Number.parseInt(String(req.query.page ?? "1"), 10) || 1));
    const { items, total } = await getAuditRepository().search(f, (page - 1) * PAGE, PAGE);
    res.json({ items: items.map(publicRow), total, page, pageSize: PAGE });
  } catch (e) {
    next(e);
  }
});

/** Escapes one CSV cell and neutralizes spreadsheet formulas. */
const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // CSV/formula injection
  return `"${s.replace(/"/g, '""')}"`;
};

const exportLimiter = rateLimitByAccount({
  name: "aux_audit_csv",
  limit: 10,
  windowMs: 60 * 60_000,
  key: (req) => (req.auth ? `${req.auth.role}:${req.auth.sub}` : null),
  message: "Demasiadas exportaciones. Intenta más tarde.",
});

/** Owner: audit log export as CSV. */
auxiliaresRouter.get("/audit.csv", exportLimiter, async (req, res, next) => {
  try {
    const a = actorOf(req, res);
    if (!a) return;
    const chainKey = ownChainKey(a);
    if (!(await can(a, "audit.export", { chainKey }))) return void res.status(403).json({ error: "No tienes permiso para exportar esta bitácora.", code: "FORBIDDEN" });
    const f = parseFilters(req, res, chainKey);
    if (!f) return;
    const { items } = await getAuditRepository().search(f, 0, CSV_MAX);
    await audit.log({ chainKey, actor: snapshotFor(a), action: "audit.exported", after: { rows: items.length }, req });
    const head = ["fecha_utc", "seq", "actor", "accion", "objeto", "paciente", "antes", "despues", "hash"];
    const lines = items.map((r) => [r.createdAt, r.seq, r.actorDisplay, r.action, r.object, r.patientId, r.before, r.after, r.hash].map(csvCell).join(","));
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="bitacora.csv"');
    res.setHeader("Cache-Control", "no-store");
    res.send("\uFEFF" + [head.join(","), ...lines].join("\r\n"));
  } catch (e) {
    next(e);
  }
});

/** Notification recipient for an owner actor. */
function recipientOf(a: Actor): { rt: RecipientType; rid: string } {
  return { rt: a.kind === "doctor" ? "doctor" : (a.role as RecipientType), rid: a.id };
}

/** Owner: their notifications (newest first). */
auxiliaresRouter.get("/notifications", async (req, res, next) => {
  try {
    const a = actorOf(req, res);
    if (!a) return;
    if (!(await can(a, "notifications.own"))) return void res.status(403).json({ error: "No tienes permiso.", code: "FORBIDDEN" });
    const page = Math.max(1, Math.min(1000, Number.parseInt(String(req.query.page ?? "1"), 10) || 1));
    const { rt, rid } = recipientOf(a);
    const r = await getNotificationRepository().list(rt, rid, (page - 1) * 20, 20);
    res.json({
      items: r.items.map((n) => ({ id: n.id, type: n.type, title: renderNotification(n).title, readAt: n.readAt, createdAt: n.createdAt })),
      total: r.total,
      unread: r.unread,
      page,
    });
  } catch (e) {
    next(e);
  }
});

/** Marks notifications as read. */
auxiliaresRouter.post("/notifications/read", async (req, res, next) => {
  try {
    const a = actorOf(req, res);
    if (!a) return;
    const body = (req.body ?? {}) as { ids?: unknown; all?: unknown };
    let ids: string[] | "all";
    if (body.all === true) ids = "all";
    else if (Array.isArray(body.ids) && body.ids.length > 0 && body.ids.length <= 100 && body.ids.every((x) => typeof x === "string" && ID.test(x))) ids = body.ids as string[];
    else return void res.status(400).json({ error: "Indica las notificaciones a marcar como leídas.", code: "VALIDATION_ERROR" });
    const { rt, rid } = recipientOf(a);
    // Scoped by recipient in the query itself: another account's ids never match (no IDOR).
    const updated = await getNotificationRepository().markRead(rt, rid, ids, new Date());
    res.json({ updated });
  } catch (e) {
    next(e);
  }
});
