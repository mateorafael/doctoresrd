/**
 * Shared helpers for the institutions module: errors, async wrapper, text cleanup.
 */
import type { NextFunction, Request, Response } from "express";
import { appendAuditEvent, type ActorSnapshot } from "../auxiliares/audit";
import { can } from "../auxiliares/can";
import { cleanText } from "../services/sanitize";
import { instAvailable } from "./db";
import { instPendingLegal } from "./staffLegal";

/** Error with HTTP status and code. */
export class InstError extends Error {
  constructor(public status: number, public code: string, msg: string) {
    super(msg);
  }
}
/** 403 error. */
export const forbidden = () => new InstError(403, "FORBIDDEN", "No tienes permiso para esta acción.");
/** 404 error. */
export const notFound = () => new InstError(404, "NOT_FOUND", "No encontrado.");
/** 400 validation error. */
export const invalid = (msg: string, code = "VALIDATION_ERROR") => new InstError(400, code, msg);
/** Wraps an async handler and turns InstError into a JSON response. */
export const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
  if (!instAvailable()) return void res.status(503).json({ error: "Instituciones requiere la base de datos.", code: "INSTITUCIONES_UNAVAILABLE" });
  fn(req, res).catch((e) => {
    if (e instanceof InstError) return void res.status(e.status).json({ error: e.message, code: e.code });
    next(e);
  });
};
/** Central can() — the ONLY authorization decision for institution users. */
export async function requireInstPerm(req: Request, permission: string): Promise<void> {
  const c = req.inst;
  if (!c) throw new InstError(401, "UNAUTHORIZED", "Inicia sesión.");
  if (!c.actor.approved) throw new InstError(403, "NOT_VERIFIED", "La institución aún no ha sido verificada.");
  // F4: administradores y auxiliares deben aceptar primero los documentos (incl. confidencialidad). Sin caché.
  if (c.actor.role !== "owner" && (await instPendingLegal(c.user.id)).length) throw new InstError(403, "LEGAL_PENDING", "Acepta los documentos pendientes antes de continuar.");
  if (!(await can(c.actor, permission, { chainKey: c.chainKey }))) throw forbidden();
}
/** Hash-chained audit; payloads carry IDs/enums only. */
export async function instAudit(req: Request | undefined, chainKey: string, actor: ActorSnapshot, action: string, extra: { object?: string; after?: Record<string, unknown>; before?: Record<string, unknown> } = {}) {
  await appendAuditEvent({ chainKey, actor, action, object: extra.object ?? null, after: extra.after, before: extra.before, req });
}
/** Short free-text field cleaner (same rules as the Auxiliares module). */
export const text = cleanText;
/** Only the digits of a value. */
export const digits = (v: unknown) => (typeof v === "string" ? v.replace(/\D/g, "") : "");
