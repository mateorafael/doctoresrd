/**
 * Facturación HTTP routes for owners and auxiliares: entity activation, ARS,
 * encounters, and the sub-routers for calculation, payments, claims, receipts,
 * tariffs and reports.
 */
import { Router, type Request } from "express";
import { INSURERS } from "@doctoresrd/shared";
import { requireRoles } from "../middleware/auth";
import { billingEnabled } from "../config/features";
import { ctx, entityOf, factAudit, invalid, notFound, ownerContext, requireOwner, requirePerm, staffContext, wrap } from "./context";
import { factDb } from "./db";
import { activateEntity, entityView, parseEntityPatch } from "./entities";
import { searchIcd10 } from "./icd10";
import { arsName, ensurePatientInsurances } from "./insurance";
import { FACT_PERMS } from "./permissions";
import { projectEntity } from "./projection";
import { tariffRoutes } from "./routesTariffs";
import { calcRoutes } from "./routesCalc";
import { pagosRoutes } from "./routesPagos";
import { claimRoutes } from "./routesClaims";
import { reportRoutes } from "./routesReports";
import { fiscalRoutes } from "./routesFiscal";
import { ledgerFor } from "./payments";
import { priceEncounter, summaryFor } from "./pricing";
import { getPatient } from "../data/accountStore";

const P = FACT_PERMS;
/** Parses a YYYY-MM-DD query date (end = end of that day). */
const dateParam = (v: unknown, end = false): Date | undefined => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  return new Date(`${v}T${end ? "23:59:59.999" : "00:00:00.000"}-04:00`);
};
/** Display label only (UI); never logged / audited. */
const patientLabel = (id: string) => getPatient(id)?.name ?? null;

/** All facturación endpoints; mounted twice (owner bearer / staff portal) with a different context loader. */
function buildFactRouter(): Router {
  const r = Router();

  // ---- entidad ----
  r.get("/entidad", wrap(async (req, res) => {
    const c = ctx(req);
    if (!c.entity) return res.json({ activated: false, isOwner: c.isOwner });
    res.json({ activated: c.entity.active, isOwner: c.isOwner, entity: entityView(c.entity) });
  }));

  /** Activates Facturación for the owner (creates the billing entity). */
  r.post("/entidad/activar", wrap(async (req, res) => {
    requireOwner(req);
    const c = ctx(req);
    const { entity, created } = await activateEntity(c.ownerType, c.ownerId, c.chainKey);
    await factAudit(req, c, "fact.entidad.activada", { object: `fact_entity:${entity.id}`, after: { created } });
    // Retroactive migration from the configured cutoff (async; idempotent).
    void projectEntity(entity, { backfilled: true }).catch(() => {});
    res.status(created ? 201 : 200).json({ entity: entityView(entity) });
  }));

  /** Updates the billing entity. */
  r.patch("/entidad", wrap(async (req, res) => {
    requireOwner(req);
    const e = entityOf(req);
    const data = parseEntityPatch((req.body ?? {}) as Record<string, unknown>);
    const u = await factDb().factBillingEntity.update({ where: { id: e.id }, data });
    await factAudit(req, ctx(req), "fact.entidad.editada", { object: `fact_entity:${e.id}`, after: { fields: Object.keys(data) } });
    res.json({ entity: entityView(u) });
  }));

  /** Serves the entity's logo or stamp image. */
  r.get("/entidad/:kind(logo|sello)", wrap(async (req, res) => {
    const e = entityOf(req);
    const [b, m] = req.params.kind === "logo" ? [e.logo, e.logoMime] : [e.stamp, e.stampMime];
    if (!b || !m) throw notFound();
    res.setHeader("Content-Type", m);
    res.setHeader("Cache-Control", "private, no-store");
    res.send(Buffer.from(b));
  }));

  /** Accepted ARS and provider codes. */
  r.get("/ars", wrap(async (req, res) => {
    const e = entityOf(req);
    await requirePerm(req, P.ver);
    const codes = await factDb().factProviderCode.findMany({ where: { entityId: e.id } });
    res.json({ ars: INSURERS.map((i) => ({ ...i, providerCode: codes.find((c) => c.arsId === i.id)?.code ?? null })) });
  }));

  /** Sets the provider code (código de prestador) for an ARS. */
  r.put("/ars/:arsId/codigo-prestador", wrap(async (req, res) => {
    requireOwner(req);
    const e = entityOf(req);
    const arsId = req.params.arsId;
    if (!arsName(arsId)) throw invalid("ARS desconocida.");
    const code = typeof req.body?.code === "string" ? req.body.code.trim().slice(0, 40) : "";
    const db = factDb();
    if (!code) await db.factProviderCode.deleteMany({ where: { entityId: e.id, arsId } });
    else await db.factProviderCode.upsert({ where: { entityId_arsId: { entityId: e.id, arsId } }, create: { entityId: e.id, arsId, code }, update: { code } });
    await factAudit(req, ctx(req), "fact.codigo_prestador", { object: `fact_entity:${e.id}`, after: { arsId, set: !!code } });
    res.json({ arsId, providerCode: code || null });
  }));

  // ---- encuentros ----
  r.get("/encuentros", wrap(async (req, res) => {
    const e = entityOf(req);
    await requirePerm(req, P.ver);
    await projectEntity(e).catch(() => undefined); // catch up on load (idempotent)
    const q = req.query;
    const where: Record<string, unknown> = { entityId: e.id };
    const from = dateParam(q.desde), to = dateParam(q.hasta, true);
    if (from || to) where.serviceDate = { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
    for (const [k, f] of [["estado", "status"], ["tipo", "type"], ["ars", "arsId"], ["paciente", "patientId"]] as const)
      if (typeof q[k] === "string" && q[k]) where[f] = q[k];
    const c = ctx(req);
    // staff scoped to some professionals: only theirs
    if (c.actor.kind === "staff") {
      const allowed: string[] = [];
      const pros = await factDb().factEncounter.findMany({ where: { entityId: e.id }, distinct: ["professionalId"], select: { professionalId: true } });
      for (const p of pros) if (await canSee(req, p.professionalId)) allowed.push(p.professionalId);
      where.professionalId = { in: allowed };
    }
    const page = Math.max(1, Number(q.pagina) || 1);
    const [total, rows] = await Promise.all([
      factDb().factEncounter.count({ where }),
      factDb().factEncounter.findMany({ where, orderBy: [{ serviceDate: "desc" }, { number: "desc" }], skip: (page - 1) * 50, take: 50, include: { lines: { orderBy: { position: "asc" } } } }),
    ]);
    const sums = await Promise.all(rows.map((x) => summaryFor(factDb(), x)));
    const cobros = await Promise.all(rows.map((x) => (x.status === "sin_facturar" || x.status === "anulado" ? null : ledgerFor(factDb(), x.id))));
    res.json({ total, page, pageSize: 50, encounters: rows.map((x, i) => ({ ...x, patientName: patientLabel(x.patientId), calculo: sums[i], cobro: cobros[i] })) });
  }));

  /** One encounter with lines and totals. */
  r.get("/encuentros/:id", wrap(async (req, res) => {
    const e = entityOf(req);
    const x = await factDb().factEncounter.findFirst({ where: { id: req.params.id, entityId: e.id }, include: { lines: { orderBy: { position: "asc" } } } });
    if (!x) throw notFound();
    await requirePerm(req, P.ver, x.professionalId);
    const insurances = await ensurePatientInsurances(factDb(), x.patientId);
    const charges = x.status === "sin_facturar" ? [] : await factDb().factCharge.findMany({ where: { encounterId: x.id }, orderBy: { position: "asc" } });
    res.json({ encounter: { ...x, patientName: patientLabel(x.patientId) }, insurances, calculo: await priceEncounter(factDb(), x), resumen: await summaryFor(factDb(), x), charges });
  }));

  // ---- CIE-10 ----
  r.get("/cie10", wrap(async (req, res) => {
    entityOf(req);
    await requirePerm(req, P.ver);
    res.json({ codes: await searchIcd10(String(req.query.q ?? "")) });
  }));

  tariffRoutes(r);
  calcRoutes(r);
  pagosRoutes(r);
  fiscalRoutes(r);
  claimRoutes(r);
  reportRoutes(r);
  return r;
}

/** Whether the user may see a given professional's encounters. */
async function canSee(req: Request, professionalId: string): Promise<boolean> {
  try {
    await requirePerm(req, FACT_PERMS.ver, professionalId);
    return true;
  } catch {
    return false;
  }
}

/** /facturacion — owner (médico, farmacia, laboratorio) */
export function factOwnerRouter(): Router {
  const r = Router();
  r.use(requireRoles("doctor", "pharmacy", "laboratory"), ownerContext(), buildFactRouter());
  return r;
}
/** /auxiliares/portal/facturacion — staff (Auxiliares portal session) */
export function factStaffRouter(): Router {
  const r = Router();
  // The staff portal router is a process-wide singleton: re-check the flag per request so "flag off" really means off.
  r.use((_req, res, next) => (billingEnabled() ? next() : void res.status(404).json({ error: "No encontrado.", code: "NOT_FOUND" })));
  r.use(staffContext(), buildFactRouter());
  return r;
}
