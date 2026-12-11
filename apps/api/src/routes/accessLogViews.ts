/**
 * Access-log viewers.
 *   GET /admin/access-log   — admin audit screen: filters (patient cédula, actor
 *       type / id, action, date range in DR days), paginated. Opening it is itself
 *       logged (admin.audit_view; patientId set when filtered by a patient).
 *   GET /patients/me/access-log — "Quién vio mi historial": every access to the
 *       patient's data except the patient's own views.
 */
import { Router, type Request, type Response } from "express";
import {
  normalizeCedula,
  type AccessLogAction,
  type AccessLogEntry,
  type AccessLogPage,
  type AccessLogView,
  type AccountRole,
} from "@doctoresrd/shared";
import { getAccessLog, type AccessLogFilters } from "../data/accessLog";
import { findPatientByCedula, getFacility, getPatient } from "../data/accountStore";
import { getDoctor } from "../data/fake";
import { requireAdminAuth, requirePatientAuth } from "../middleware/auth";
import { getClientIp, hashClientIp } from "../services/reviewSecurity";
import { moduleLogger } from "../observability/logger";

const log = moduleLogger("access-log-views");

const ACCESS_LOG_ACTIONS: readonly AccessLogAction[] = [
  "patient.lookup",
  "patient.lookup_miss",
  "record.view",
  "record.add",
  "record.print",
  "record.attachment_view",
  "patient.bio_update",
  "patient.insurance_update",
  "prescription.fulfill",
  "lab_order.fulfill",
  "prescription.void",
  "facility.alert_read",
  "patient.tag_add",
  "patient.tag_remove",
  "patient.create",
  "patient.recovery_code",
  "patient.claim",
  "patient.recover",
  "facility.verify",
  "facility.reject",
  "doctor.verify",
  "doctor.reject",
  "admin.audit_view",
  "dependent.update",
  "dependent.migrate",
  "admin.user_view",
  "admin.user_edit",
  "admin.user_reset",
  "admin.user_delete",
  "referral.send",
  "referral.received",
];
const ACTOR_TYPES: readonly AccountRole[] = ["doctor", "pharmacy", "laboratory", "patient", "admin"];
const MAX_PAGE_SIZE = 100;

/** "YYYY-MM-DD" (DR calendar day, UTC-4 all year) → start of that day as an instant. */
export function drDayStart(day: unknown): Date | null {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const d = new Date(`${day}T04:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Display name and institution of whoever opened the record. */
function resolveActor(actorType: AccountRole, actorId: string): { name: string; institution: string | null } {
  if (actorType === "doctor") {
    const d = getDoctor(actorId);
    const loc = d?.locations?.[0];
    return { name: d?.name ?? "Médico", institution: loc?.name || null };
  }
  if (actorType === "pharmacy" || actorType === "laboratory") {
    const f = getFacility(actorId);
    const fallback = actorType === "pharmacy" ? "Farmacia" : "Laboratorio";
    return { name: f?.name ?? fallback, institution: f?.name ?? null };
  }
  if (actorType === "patient") return { name: getPatient(actorId)?.name ?? "Paciente", institution: null };
  return { name: "Administración de DoctoresRD", institution: null };
}

/** "Referido por Dr. X" / "Referido a Dr. Y" for referral rows (entity referral:<id>:from|to:<doctorId>). */
function referralDetail(e: Pick<AccessLogEntry, "action" | "entity">): string | null {
  if (e.action !== "referral.received" && e.action !== "referral.send") return null;
  const m = /^referral:[^:]+:(from|to):(.+)$/.exec(e.entity ?? "");
  if (!m) return null;
  const name = getDoctor(m[2])?.name ?? "otro médico";
  return m[1] === "from" ? `Referido por ${name}` : `Referido a ${name}`;
}

/** Access-log entry as shown (patient name only for admins). */
function toView(e: AccessLogEntry, withPatient: boolean): AccessLogView {
  const actor = resolveActor(e.actorType, e.actorId);
  const v: AccessLogView = {
    id: e.id,
    actorType: e.actorType,
    actorId: e.actorId,
    actorName: actor.name,
    actorInstitution: actor.institution,
    action: e.action,
    entity: e.entity,
    detail: referralDetail(e),
    createdAt: e.createdAt,
  };
  if (withPatient) {
    const p = e.patientId ? getPatient(e.patientId) : undefined;
    v.patientId = e.patientId;
    v.patientName = p?.name ?? null;
    v.patientCedula = p?.cedula ?? null;
  }
  return v;
}

/** Page and page size from the query. */
function pageParams(req: Request, defaultSize: number): { page: number; pageSize: number } {
  const page = Math.max(1, Math.min(10_000, Number.parseInt(String(req.query.page ?? "1"), 10) || 1));
  const pageSize = Math.max(1, Math.min(MAX_PAGE_SIZE, Number.parseInt(String(req.query.pageSize ?? defaultSize), 10) || defaultSize));
  return { page, pageSize };
}

/** 400 response. */
function bad(res: Response, code: string, error: string) {
  res.status(400).json({ error, code });
}

/** Admin access-log routes. */
export const adminAccessLogRouter = Router();

/** Who opened which record, filterable (admin). */
adminAccessLogRouter.get("/access-log", requireAdminAuth, (req, res, next) => {
  (async () => {
    const q = req.query;
    const filters: AccessLogFilters = {};
    let patientFilterMiss = false;
    if (typeof q.cedula === "string" && q.cedula.trim()) {
      const ced = normalizeCedula(q.cedula);
      if (!ced) return bad(res, "INVALID_CEDULA", "La cédula debe tener 11 dígitos.");
      const p = findPatientByCedula(ced);
      if (p) filters.patientId = p.id;
      else patientFilterMiss = true;
    }
    if (typeof q.actorType === "string" && q.actorType) {
      if (!ACTOR_TYPES.includes(q.actorType as AccountRole)) return bad(res, "INVALID_ACTOR_TYPE", "Tipo de actor no válido.");
      filters.actorType = q.actorType as AccountRole;
    }
    if (typeof q.actorId === "string" && q.actorId.trim()) filters.actorId = q.actorId.trim().slice(0, 100);
    if (typeof q.action === "string" && q.action) {
      if (!ACCESS_LOG_ACTIONS.includes(q.action as AccessLogAction)) return bad(res, "INVALID_ACTION", "Acción no válida.");
      filters.action = q.action as AccessLogAction;
    }
    if (q.from) {
      const d = drDayStart(q.from);
      if (!d) return bad(res, "INVALID_DATE", "Fecha no válida (AAAA-MM-DD).");
      filters.from = d;
    }
    if (q.to) {
      const d = drDayStart(q.to);
      if (!d) return bad(res, "INVALID_DATE", "Fecha no válida (AAAA-MM-DD).");
      filters.to = new Date(d.getTime() + 24 * 3600_000); // inclusive day
    }
    const { page, pageSize } = pageParams(req, 50);

    // Viewing the audit log is itself on record (before returning anything).
    try {
      const ua = req.headers["user-agent"];
      const summary = Object.entries({
        cedula: q.cedula ? "sí" : undefined,
        actorType: filters.actorType,
        actorId: filters.actorId,
        action: filters.action,
        from: q.from,
        to: q.to,
        page: String(page),
      })
        .filter(([, v]) => v)
        .map(([k, v]) => `${k}=${v}`)
        .join("&");
      await getAccessLog().append({
        actorType: "admin",
        actorId: req.auth?.sub ?? "admin",
        patientId: filters.patientId ?? null,
        action: "admin.audit_view",
        entity: `audit:${summary}`.slice(0, 300),
        ipHash: hashClientIp(getClientIp(req)),
        userAgent: typeof ua === "string" ? ua : null,
      });
    } catch (err) {
      log.error({ err: { message: (err as Error)?.message } }, "audit view could not be logged");
      res.status(503).json({ error: "No se pudo registrar el acceso. Intenta de nuevo.", code: "ACCESS_LOG_UNAVAILABLE" });
      return;
    }

    if (patientFilterMiss) {
      const body: AccessLogPage = { items: [], total: 0, page, pageSize };
      res.json(body);
      return;
    }
    const { items, total } = await getAccessLog().search(filters, (page - 1) * pageSize, pageSize);
    res.set("Cache-Control", "no-store");
    const body: AccessLogPage = { items: items.map((e) => toView(e, true)), total, page, pageSize };
    res.json(body);
  })().catch(next);
});

/** Patient access-log routes (Ley 172-13: patients can see who viewed their data). */
export const patientAccessLogRouter = Router();

/** Who opened the patient's own record. */
patientAccessLogRouter.get("/me/access-log", requirePatientAuth, (req, res, next) => {
  (async () => {
    const me = req.auth!.sub;
    if (!getPatient(me)) {
      res.status(404).json({ error: "Paciente no encontrado", code: "PATIENT_NOT_FOUND" });
      return;
    }
    const { page, pageSize } = pageParams(req, 25);
    const { items, total } = await getAccessLog().search(
      { patientId: me, excludeActor: { actorType: "patient", actorId: me } },
      (page - 1) * pageSize,
      pageSize
    );
    res.set("Cache-Control", "no-store");
    const body: AccessLogPage = { items: items.map((e) => toView(e, false)), total, page, pageSize };
    res.json(body);
  })().catch(next);
});

/**
 * One page of the patient-facing view of a patient's access log (everything except the patient's own
 * views; no IP hash / user agent). Shared by the doctor and admin read-only viewers.
 */
export async function patientAccessLogPage(req: Request, patientId: string): Promise<AccessLogPage> {
  const { page, pageSize } = pageParams(req, 25);
  const { items, total } = await getAccessLog().search(
    { patientId, excludeActor: { actorType: "patient", actorId: patientId } },
    (page - 1) * pageSize,
    pageSize
  );
  return { items: items.map((e) => toView(e, false)), total, page, pageSize };
}
