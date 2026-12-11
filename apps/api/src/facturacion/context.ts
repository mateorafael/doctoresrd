/**
 * Request context for the Facturación module: who is billing (owner or
 * auxiliar), for which billing entity, plus shared error helpers.
 */
import type { NextFunction, Request, Response } from "express";
import type { FactBillingEntity } from "@prisma/client";
import { audit, type ActorSnapshot } from "../auxiliares/audit";
import { actorFromAuth, can, ownChainKey, type Actor, type StaffActor } from "../auxiliares/can";
import { snapshotFor } from "../auxiliares/routes";
import { chainKeyOf, staffSnapshot } from "../auxiliares/staff/service";
import { factAvailable, factDb } from "./db";

/** Who is acting on which billing entity. Built per request, never cached. */
type FactCtx = {
  chainKey: string;
  ownerType: "doctor" | "pharmacy" | "laboratory";
  ownerId: string;
  entity: FactBillingEntity | null;
  actor: Actor | StaffActor;
  snapshot: ActorSnapshot;
  /** propietario/administrador of the entity (never staff) */
  isOwner: boolean;
};

declare module "express-serve-static-core" {
  interface Request {
    fact?: FactCtx;
  }
}

/** Facturación error with HTTP status and code. */
export class FactError extends Error {
  constructor(public status: number, public code: string, msg: string) {
    super(msg);
  }
}
/** 403 FactError. */
const forbidden = () => new FactError(403, "FORBIDDEN", "No tienes permiso para esta acción.");
/** 404 FactError. */
export const notFound = () => new FactError(404, "NOT_FOUND", "No encontrado.");
/** 400 FactError. */
export const invalid = (msg: string, code = "VALIDATION_ERROR") => new FactError(400, code, msg);

/** Sends a FactError (or a generic 500) as JSON. */
function sendError(res: Response, err: unknown): void {
  if (err instanceof FactError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  throw err;
}

/** Wraps an async handler and turns errors into JSON responses. */
export const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).catch((e) => {
      if (e instanceof FactError) return sendError(res, e);
      next(e);
    });
  };

/** Billing entity of a chain (doctor or facility), if activated. */
async function loadEntity(chainKey: string): Promise<FactBillingEntity | null> {
  return factDb().factBillingEntity.findUnique({ where: { chainKey } });
}

/** Answers 503 when Facturación has no database (returns true when it did). */
function unavailable(res: Response): boolean {
  if (factAvailable()) return false;
  res.status(503).json({ error: "Facturación requiere la base de datos (no disponible en modo demo).", code: "BILLING_UNAVAILABLE" });
  return true;
}

/** Owner (doctor / pharmacy / laboratory bearer) acting on their own entity. */
const mw =
  (fn: (req: Request, res: Response) => Promise<boolean>) =>
  (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).then(
      (go) => (go ? next() : undefined),
      (e) => (e instanceof FactError ? sendError(res, e) : next(e))
    );
  };

/** Middleware that builds the owner's billing context. */
export function ownerContext() {
  return mw(async (req, res) => {
    if (unavailable(res)) return false;
    const a = actorFromAuth(req.auth);
    if (!a) throw forbidden();
    const chainKey = ownChainKey(a);
    const ownerType = (a.kind === "doctor" ? "doctor" : a.role) as FactCtx["ownerType"];
    req.fact = { chainKey, ownerType, ownerId: a.id, entity: await loadEntity(chainKey), actor: a, snapshot: snapshotFor(a), isOwner: true };
    return true;
  });
}

/** Staff (Auxiliares portal, drd_staff cookie) acting for their membership's owner. */
export function staffContext() {
  return mw(async (req, res) => {
    if (unavailable(res)) return false;
    const st = req.staff;
    if (!st?.membership) throw forbidden();
    const m = st.membership;
    const chainKey = chainKeyOf(m.ownerType, m.ownerId);
    req.fact = {
      chainKey,
      ownerType: m.ownerType,
      ownerId: m.ownerId,
      entity: await loadEntity(chainKey),
      actor: { kind: "staff", id: st.user.id, membershipId: m.id },
      snapshot: staffSnapshot(st.user, m),
      isOwner: false,
    };
    return true;
  });
}

/** The billing context attached to the request. */
export function ctx(req: Request): FactCtx {
  if (!req.fact) throw forbidden();
  return req.fact;
}
/** The billing entity (throws when Facturación is not activated). */
export function entityOf(req: Request): FactBillingEntity {
  const c = ctx(req);
  if (!c.entity || !c.entity.active) throw new FactError(409, "BILLING_NOT_ACTIVE", "La facturación no está activada para esta entidad.");
  return c.entity;
}

/** Central can() over the entity's chain. professionalId narrows staff grants scoped to professionals. */
export async function requirePerm(req: Request, permission: string, professionalId?: string): Promise<void> {
  const c = ctx(req);
  if (!(await can(c.actor, permission, { chainKey: c.chainKey, ...(professionalId ? { professionalId } : {}) }))) throw forbidden();
}
/** Anular, notas de crédito, tarifarios, configuración: propietario/administrador only. */
export function requireOwner(req: Request): void {
  if (!ctx(req).isOwner) throw new FactError(403, "OWNER_ONLY", "Solo el propietario o administrador puede hacer esto.");
}

/**
 * Billing audit on the existing hash-chained audit_events (fail-open). Payloads carry
 * IDs, enums, dates and amounts only — never patient name / cédula / email / phone /
 * free text (sanitizeValues enforces it too).
 */
export async function factAudit(req: Request | undefined, c: Pick<FactCtx, "chainKey" | "snapshot">, action: string, extra: { object?: string; patientId?: string | null; before?: unknown; after?: unknown } = {}) {
  return audit.log({ chainKey: c.chainKey, actor: c.snapshot, action, req, ...extra });
}
