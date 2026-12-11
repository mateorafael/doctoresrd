/**
 * Admin "Usuarios" (hidden admin panel): counters, one list of every user, detail,
 * contact-data edits and password-reset emails.
 *
 *   GET   /admin/users/counts
 *   GET   /admin/users?type&status&claimed&active&q&sort&page&pageSize
 *   GET   /admin/users/dependents-18?q&sort&page&pageSize   (18+ not yet migrated)
 *   GET   /admin/users/:type/:id
 *   PATCH /admin/users/:type/:id            { cedula?, birthDate?, phone?, email? }
 *   POST  /admin/users/:type/:id/password-reset
 *   GET   /admin/users/:type/:id/purge-preview   what "Eliminar completamente" would remove
 *   DELETE /admin/users/:type/:id                { confirm, deleteDependents? }  permanent, see services/userPurge.ts
 *
 * Admin token only. Every detail view, search, edit and reset is written FIRST to the
 * append-only access log (old → new values, cédula masked); if that row can't be
 * written nothing happens (503). Rate-limited per IP. Responses never carry password
 * hashes, tokens or reset links.
 */
import { Router, type Request, type Response } from "express";
import { getAccessLog } from "../data/accessLog";
import { patientAccessLogPage } from "./accessLogViews";
import { createPasswordReset } from "../data/authStore";
import { createAccountPasswordReset, isPatientClaimed, patients } from "../data/accountStore";
import { requireAdminAuth } from "../middleware/auth";
import { recordEvent } from "../observability/events";
import { moduleLogger } from "../observability/logger";
import { maskEmail } from "../observability/redact";
import { deliverAdminPasswordReset } from "../services/passwordResetEmail";
import { createLimiter, clientKey, rateLimitByIp, sendRateLimited } from "../services/rateLimit";
import { getClientIp, hashClientIp } from "../services/reviewSecurity";
import {
  ADMIN_USER_TYPES,
  countUsers,
  getUserDetail,
  listOverdueDependents,
  listUsers,
  planUserEdits,
  UserEditError,
  type AdminUserQuery,
  type AdminUserType,
} from "../services/adminUsers";
import { auditEntity, confirmationMatches, executePurge, planPurge, PurgeError } from "../services/userPurge";
import type { AccessLogAction } from "@doctoresrd/shared";

const log = moduleLogger("admin-users");

/** Admin user management (patients, doctors, facilities). */
export const adminUsersRouter = Router();

const USERS_READ_PER_MIN = 120;
const USERS_WRITE_PER_10MIN = 30;
const USERS_RESET_PER_HOUR = 10;
/** Admin-triggered reset emails allowed per user per hour. */
export const USERS_RESET_PER_USER_PER_HOUR = 3;

const readLimit = rateLimitByIp({ limit: USERS_READ_PER_MIN, windowMs: 60_000, message: "Demasiadas consultas. Espera un momento.", name: "adminUsers.readLimit" });
const writeLimit = rateLimitByIp({ limit: USERS_WRITE_PER_10MIN, windowMs: 10 * 60_000, message: "Demasiados cambios seguidos. Espera unos minutos.", name: "adminUsers.writeLimit" });
const resetIpLimiter = createLimiter(USERS_RESET_PER_HOUR, 60 * 60_000, "adminUsers.resetIpLimiter");
const resetUserLimiter = createLimiter(USERS_RESET_PER_USER_PER_HOUR, 60 * 60_000, "adminUsers.resetUserLimiter");

adminUsersRouter.use(requireAdminAuth);

/** Error response. */
function bad(res: Response, status: number, code: string, error: string): void {
  res.status(status).json({ error, code });
}

/** Writes an audit entry; responds 500 and returns false if that fails. */
async function audit(req: Request, res: Response, action: AccessLogAction, entity: string): Promise<boolean> {
  try {
    const ua = req.headers["user-agent"];
    await getAccessLog().append({
      actorType: "admin",
      actorId: req.auth?.sub ?? "admin",
      patientId: null,
      action,
      entity,
      ipHash: hashClientIp(getClientIp(req)),
      userAgent: typeof ua === "string" ? ua : null,
    });
    return true;
  } catch (err) {
    log.error({ err: { message: (err as Error)?.message }, action }, "admin users audit write failed; refused");
    bad(res, 503, "ACCESS_LOG_FAILED", "No pudimos registrar la acción. Intenta de nuevo en unos segundos.");
    return false;
  }
}

/** Validates the user type. */
function parseType(v: unknown): AdminUserType | null {
  return (ADMIN_USER_TYPES as readonly string[]).includes(String(v)) ? (v as AdminUserType) : null;
}

/** Query value yes/no to a boolean. */
function triBool(v: unknown, yes: string, no: string): boolean | undefined | "invalid" {
  if (v === undefined || v === "" || v === "all") return undefined;
  if (v === yes) return true;
  if (v === no) return false;
  return "invalid";
}

/** Users per type. */
adminUsersRouter.get("/counts", readLimit, (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(countUsers());
});

/** Lists users with filters. */
adminUsersRouter.get("/", readLimit, (req, res, next) => {
  (async () => {
    const q: AdminUserQuery = {};
    if (req.query.type !== undefined && req.query.type !== "" && req.query.type !== "all") {
      const t = parseType(req.query.type);
      if (!t) return bad(res, 400, "INVALID_TYPE", "Tipo de usuario no válido.");
      q.type = t;
    }
    if (req.query.status !== undefined && req.query.status !== "" && req.query.status !== "all") {
      const s = String(req.query.status);
      if (!["verified", "pending", "rejected", "none"].includes(s)) return bad(res, 400, "INVALID_STATUS", "Estado no válido.");
      q.status = s as AdminUserQuery["status"];
    }
    const claimed = triBool(req.query.claimed, "claimed", "unclaimed");
    if (claimed === "invalid") return bad(res, 400, "INVALID_CLAIMED", "Filtro de reclamado no válido.");
    q.claimed = claimed;
    const active = triBool(req.query.active, "active", "inactive");
    if (active === "invalid") return bad(res, 400, "INVALID_ACTIVE", "Filtro de activo no válido.");
    q.active = active;
    const dependent = triBool(req.query.dependent, "dependent", "regular");
    if (dependent === "invalid") return bad(res, 400, "INVALID_DEPENDENT", "Filtro de dependiente no válido.");
    q.dependent = dependent;
    const sort = req.query.sort === undefined || req.query.sort === "" ? "signup_desc" : String(req.query.sort);
    if (sort !== "signup_desc" && sort !== "signup_asc") return bad(res, 400, "INVALID_SORT", "Orden no válido.");
    q.sort = sort;
    const text = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (text.length > 100) return bad(res, 400, "INVALID_QUERY", "La búsqueda es demasiado larga.");
    if (text) q.q = text;
    const page = Number(req.query.page ?? 1);
    const pageSize = Number(req.query.pageSize ?? 25);
    q.page = Number.isFinite(page) ? page : 1;
    q.pageSize = Number.isFinite(pageSize) ? pageSize : 25;
    // Searching is a lookup of people: it is recorded (what was typed is not).
    if (text && !(await audit(req, res, "admin.user_view", "users:search"))) return;
    res.setHeader("Cache-Control", "no-store");
    res.json(listUsers(q));
  })().catch(next);
});

/**
 * Dependientes who turned 18 (DR calendar) and were not migrated yet. Read-only; every view
 * (and search) is written first to the access log, and the cédula is always masked.
 */
adminUsersRouter.get("/dependents-18", readLimit, (req, res, next) => {
  (async () => {
    const sortRaw = req.query.sort === undefined || req.query.sort === "" ? "overdue_desc" : String(req.query.sort);
    if (sortRaw !== "overdue_desc" && sortRaw !== "overdue_asc" && sortRaw !== "name") return bad(res, 400, "INVALID_SORT", "Orden no válido.");
    const text = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (text.length > 100) return bad(res, 400, "INVALID_QUERY", "La búsqueda es demasiado larga.");
    const page = Number(req.query.page ?? 1);
    const pageSize = Number(req.query.pageSize ?? 25);
    if (!(await audit(req, res, "admin.user_view", text ? "users:dependents18:search" : "users:dependents18"))) return;
    res.setHeader("Cache-Control", "no-store");
    res.json(
      listOverdueDependents({
        q: text,
        sort: sortRaw,
        page: Number.isFinite(page) ? page : 1,
        pageSize: Number.isFinite(pageSize) ? pageSize : 25,
      })
    );
  })().catch(next);
});

/** One user. */
adminUsersRouter.get("/:type/:id", readLimit, (req, res, next) => {
  (async () => {
    const type = parseType(req.params.type);
    if (!type) return bad(res, 404, "USER_NOT_FOUND", "Usuario no encontrado.");
    const detail = getUserDetail(type, req.params.id!);
    if (!detail) return bad(res, 404, "USER_NOT_FOUND", "Usuario no encontrado.");
    if (!(await audit(req, res, "admin.user_view", `user:${type}:${detail.id}`))) return;
    res.setHeader("Cache-Control", "no-store");
    res.json(detail);
  })().catch(next);
});

/** Read-only: who opened this patient's profile/record (same data the patient and the doctors see). */
adminUsersRouter.get("/patient/:id/access-log", readLimit, (req, res, next) => {
  (async () => {
    const detail = getUserDetail("patient", req.params.id!);
    if (!detail) return bad(res, 404, "USER_NOT_FOUND", "Usuario no encontrado.");
    res.setHeader("Cache-Control", "no-store");
    res.json(await patientAccessLogPage(req, detail.id));
  })().catch(next);
});

/** Edits a user (status, email, flags). */
adminUsersRouter.patch("/:type/:id", writeLimit, (req, res, next) => {
  (async () => {
    const type = parseType(req.params.type);
    if (!type) return bad(res, 404, "USER_NOT_FOUND", "Usuario no encontrado.");
    const id = req.params.id!;
    const body = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
    let plans;
    try {
      plans = planUserEdits(type, id, body);
    } catch (err) {
      if (err instanceof UserEditError) return bad(res, err.status, err.code, err.message);
      throw err;
    }
    const changes = plans.map((p) => `${p.field}: ${p.oldAudit} → ${p.newAudit}`).join("; ");
    if (!(await audit(req, res, "admin.user_edit", `user:${type}:${id} ${changes}`))) return;
    // Re-validate right before applying (the audit write awaited; another request may have raced).
    try {
      plans = planUserEdits(type, id, body);
    } catch (err) {
      if (err instanceof UserEditError) return bad(res, err.status, err.code, err.message);
      throw err;
    }
    for (const p of plans) p.apply();
    recordEvent({
      type: "admin.action",
      summary: `Admin editó datos de un usuario (${type})`,
      doctorId: type === "doctor" ? id : null,
      details: { action: "user_edit", userType: type, userId: id, fields: plans.map((p) => p.field) },
    });
    res.json(getUserDetail(type, id));
  })().catch(next);
});

/**
 * Same single-use 1 h link and same email as "Olvidé mi contraseña" / the Cuentas tab.
 * The link only goes to the user's inbox: it is never returned to the admin.
 */
adminUsersRouter.post("/:type/:id/password-reset", writeLimit, (req, res, next) => {
  (async () => {
    const type = parseType(req.params.type);
    if (!type) return bad(res, 404, "USER_NOT_FOUND", "Usuario no encontrado.");
    const id = req.params.id!;
    const detail = getUserDetail(type, id);
    if (!detail) return bad(res, 404, "USER_NOT_FOUND", "Usuario no encontrado.");
    if (type === "patient") {
      const p = patients.find((x) => x.id === id)!;
      if (!isPatientClaimed(p)) return bad(res, 409, "NOT_CLAIMED", "Este perfil aún no fue reclamado: no tiene contraseña. Usa el código de reclamo.");
      if (!p.active) return bad(res, 409, "INACTIVE", "La cuenta está inactiva.");
    }
    if (!detail.email) return bad(res, 409, "NO_EMAIL", "El usuario no tiene correo.");
    const ip = clientKey(req);
    if (resetIpLimiter.isLimited(ip)) return sendRateLimited(res, resetIpLimiter.retryAfterSeconds(ip), "Demasiados restablecimientos. Intenta más tarde.");
    const uk = `${type}:${id}`;
    if (resetUserLimiter.isLimited(uk)) return sendRateLimited(res, resetUserLimiter.retryAfterSeconds(uk), "Ya se enviaron varios enlaces a este usuario. Intenta más tarde.");
    if (!(await audit(req, res, "admin.user_reset", `user:${type}:${id} password reset → ${maskEmail(detail.email)}`))) return;
    resetIpLimiter.record(ip);
    resetUserLimiter.record(uk);
    const result = type === "doctor" ? createPasswordReset(id) : createAccountPasswordReset(type === "patient" ? "patient" : "facility", id);
    const delivery = await deliverAdminPasswordReset({
      to: detail.email,
      name: detail.name,
      resetUrl: result.resetUrl,
      expiresAt: result.expiresAt,
      ...(type === "doctor" ? { doctorId: id } : {}),
    });
    recordEvent({
      type: "admin.action",
      summary: `Admin ${delivery.emailed ? "envió" : "intentó enviar"} un restablecimiento de contraseña (${type}, ${maskEmail(detail.email)})`,
      doctorId: type === "doctor" ? id : null,
      details: { action: "user_password_reset", userType: type, userId: id, emailed: delivery.emailed },
    });
    if (delivery.emailed) res.json({ ok: true, emailed: true, emailTo: delivery.emailTo, expiresAt: delivery.expiresAt });
    else res.json({ ok: true, emailed: false, reason: delivery.reason, expiresAt: delivery.expiresAt });
  })().catch(next);
});

/** What a full deletion would remove. */
adminUsersRouter.get("/:type/:id/purge-preview", readLimit, (req, res, next) => {
  (async () => {
    const type = parseType(req.params.type);
    if (!type) return bad(res, 404, "USER_NOT_FOUND", "Usuario no encontrado.");
    const id = req.params.id!;
    let plan;
    try {
      // Preview always counts the dependents (the UI offers to delete them too).
      plan = planPurge(type, id, { deleteDependents: true });
    } catch (err) {
      if (err instanceof PurgeError) return bad(res, err.status, err.code, err.message);
      throw err;
    }
    if (!(await audit(req, res, "admin.user_view", `user:${type}:${id}:purge-preview`))) return;
    res.setHeader("Cache-Control", "no-store");
    res.json({
      type,
      id,
      name: plan.name,
      dependents: plan.dependents,
      counts: { bookings: plan.bookingIds.length, reviews: plan.reviewCount, dependents: plan.dependents.length },
    });
  })().catch(next);
});

/**
 * Permanent, total deletion of one account and all its data. Admin only, rate-limited,
 * needs the typed confirmation (name / cédula / email / RNC). The audit row (ids, role,
 * counts, masked values only) is written BEFORE anything is deleted and is kept; if it
 * can't be written nothing happens.
 */
adminUsersRouter.delete("/:type/:id", writeLimit, (req, res, next) => {
  (async () => {
    const type = parseType(req.params.type);
    if (!type) return bad(res, 404, "USER_NOT_FOUND", "Usuario no encontrado.");
    const id = req.params.id!;
    const body = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>) : {};
    const deleteDependents = body.deleteDependents === true;
    let plan;
    try {
      plan = planPurge(type, id, { deleteDependents });
    } catch (err) {
      if (err instanceof PurgeError) {
        res.status(err.status).json({ error: err.message, code: err.code, ...(err.extra ?? {}) });
        return;
      }
      throw err;
    }
    if (!confirmationMatches(plan, body.confirm)) {
      return bad(res, 400, "CONFIRMATION_MISMATCH", "La confirmación no coincide. Escribe el nombre, la cédula o el correo exacto del usuario.");
    }
    if (!(await audit(req, res, "admin.user_delete", auditEntity(plan, "start")))) return;
    let result;
    try {
      // Re-plan right before executing (the audit write awaited).
      plan = planPurge(type, id, { deleteDependents });
      result = await executePurge(plan);
    } catch (err) {
      log.error({ err: { message: (err as Error)?.message }, type, id }, "admin user purge failed");
      try {
        await getAccessLog().append({
          actorType: "admin",
          actorId: req.auth?.sub ?? "admin",
          patientId: null,
          action: "admin.user_delete",
          entity: auditEntity(plan, "failed"),
        });
      } catch {
        /* best effort */
      }
      if (err instanceof PurgeError) {
        res.status(err.status).json({ error: err.message, code: err.code, ...(err.extra ?? {}) });
        return;
      }
      return bad(res, 500, "PURGE_FAILED", "No se pudo eliminar el usuario. No se borró nada; intenta de nuevo.");
    }
    const summary = Object.entries(result.counts).map(([k, v]) => `${k}=${v}`).join(" ");
    try {
      await getAccessLog().append({
        actorType: "admin",
        actorId: req.auth?.sub ?? "admin",
        patientId: null,
        action: "admin.user_delete",
        entity: auditEntity(plan, "done", summary),
      });
    } catch (err) {
      log.error({ err: { message: (err as Error)?.message } }, "admin user purge completion audit failed");
    }
    recordEvent({
      type: "admin.action",
      summary: `Admin eliminó completamente un usuario (${type})`,
      details: { action: "user_delete", userType: type, deletedUserId: id, counts: result.counts },
    });
    res.json({ ok: true, deleted: result.deleted, counts: result.counts });
  })().catch(next);
});
