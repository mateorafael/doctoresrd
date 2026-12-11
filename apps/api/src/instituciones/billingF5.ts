/**
 * Institution ARS claims for doctors who authorized the institution to bill for them.
 */
import { grantAffiliationConsent } from "./lifecycle";
/**
 * Instituciones F5 — facturación a nivel institución (módulo de facturación existente, tipo "clinic").
 * Condición 1 de Compliance: los usuarios de la institución ven SOLO montos, estados y glosas; nunca CIE-10 ni
 * campos clínicos. Enmienda: el médico puede autorizar a usuarios NOMINADOS (que aceptaron el Acuerdo de
 * Confidencialidad) a ver/generar reclamaciones ARS de SUS encuentros en ESA institución. Se verifica en cada
 * solicitud, sin caché; la revocación corta el acceso en la siguiente. Bitácora solo con IDs.
 */
import { Router, type Request, type Response } from "express";
import { billingEnabled } from "../config/features";
import { requireDoctorAuth } from "../middleware/auth";
import { buildActorSnapshot } from "../auxiliares/audit";
import { newId } from "../auxiliares/staff/crypto";
import { getClientIp, hashClientIp } from "../services/reviewSecurity";
import { factAvailable, factDb } from "../facturacion/db";
import { claimData, claimPdf, createClaim, EXCLUDE_REASON } from "../facturacion/claims";
import { instDb } from "./db";
import { instCsrf, requireInst } from "./auth";
import { InstError, instAudit, invalid, notFound, requireInstPerm, wrap } from "./common";
import { INST_CLAIM_AUTH_HASH, INST_CLAIM_AUTH_MD, INST_CLAIM_AUTH_VERSION } from "./legal";
import { instChainKey } from "./permissions";
import { instAcceptedConfidentiality } from "./staffLegal";

/** Billing is not available. */
const off = () => new InstError(404, "BILLING_OFF", "La facturación no está disponible.");
/** Throws unless institution billing and Facturación are enabled. */
const guard = () => { if (!billingEnabled() || !factAvailable()) throw off(); };
/** The doctor's billing entity. */
const doctorEntity = (doctorId: string) => factDb().factBillingEntity.findUnique({ where: { chainKey: `doctor:${doctorId}` } });
/** Audit snapshot for a doctor. */
const docSnap = (id: string) => buildActorSnapshot({ userId: id, role: "doctor", name: id, ownerType: "doctor", ownerId: id });

/** ¿Este usuario puede ver reclamaciones con diagnósticos de este médico en esta institución? Sin caché. */
export async function claimAccess(userId: string, institutionId: string, doctorId: string): Promise<boolean> {
  const db = instDb();
  const [user, aff] = await Promise.all([
    db.instUser.findFirst({ where: { id: userId, institutionId, status: "activo" }, select: { id: true } }),
    db.instAffiliation.findFirst({ where: { institutionId, doctorId, status: "activa" }, select: { id: true } }),
  ]);
  if (!user || !aff) return false;
  const grant = await db.instClaimGrant.findFirst({ where: { institutionId, doctorId, instUserId: userId, affiliationId: aff.id, revokedAt: null }, select: { id: true } });
  return !!grant && (await instAcceptedConfidentiality(userId));
}
/** Encuentro vinculado a ESTA institución + autorización vigente del médico para ESTE usuario. */
async function authorizedEncounter(req: Request, encounterId: string) {
  await requireInstPerm(req, "inst.billing.view");
  const c = req.inst!;
  const link = await instDb().instEncounterLink.findFirst({ where: { encounterId, institutionId: c.institution.id } });
  if (!link) throw notFound();
  if (!(await claimAccess(c.user.id, c.institution.id, link.doctorId))) throw new InstError(403, "CLAIM_NOT_AUTHORIZED", "El médico no le ha autorizado a ver sus reclamaciones.");
  const ent = await doctorEntity(link.doctorId);
  if (!ent) throw notFound();
  return { link, entityId: ent.id };
}
/** Totals of charges: tariff, ARS coverage and patient share. */
const sumCharges = (cs: { tarifaCents: number; cubreArsCents: number; pacientePagaCents: number }[]) =>
  cs.reduce((a, x) => ({ tarifaCents: a.tarifaCents + x.tarifaCents, cubreArsCents: a.cubreArsCents + x.cubreArsCents, pacientePagaCents: a.pacientePagaCents + x.pacientePagaCents }), { tarifaCents: 0, cubreArsCents: 0, pacientePagaCents: 0 });

/** Institution billing routes. */
export function instBillingRouter(): Router {
  const r = Router();
  r.use(instCsrf);

  /** Activa la entidad de facturación tipo "clinic" de la institución (solo dueño). */
  r.post("/facturacion/activar", requireInst(), wrap(async (req, res) => {
    guard();
    await requireInstPerm(req, "inst.users.manage");
    const c = req.inst!;
    const chainKey = instChainKey(c.institution.id);
    const ex = await factDb().factBillingEntity.findUnique({ where: { chainKey } });
    const e = ex ?? (await factDb().factBillingEntity.create({ data: { type: "clinic", ownerType: "institution", ownerId: c.institution.id, chainKey, name: c.institution.name, rnc: c.institution.rnc, address: c.institution.address, phone: c.institution.phone, licenseNumber: c.institution.healthPermit } }));
    if (!ex) await instAudit(req, chainKey, c.snapshot, "inst.billing.activated", { object: e.id });
    res.status(ex ? 200 : 201).json({ entity: { id: e.id, type: e.type, name: e.name, active: e.active } });
  }));

  /** Facturación de la institución: montos, estados y glosas. Nunca CIE-10, notas ni datos de paciente. */
  r.get("/facturacion/encuentros", requireInst(), wrap(async (req, res) => {
    guard();
    await requireInstPerm(req, "inst.billing.view");
    const c = req.inst!;
    const links = await instDb().instEncounterLink.findMany({ where: { institutionId: c.institution.id }, orderBy: { createdAt: "desc" }, take: 500 });
    const ids = links.map((l) => l.encounterId);
    const [encs, charges, glosas, grants] = await Promise.all([
      factDb().factEncounter.findMany({ where: { id: { in: ids } }, select: { id: true, number: true, professionalId: true, serviceDate: true, status: true, arsId: true, type: true } }),
      factDb().factCharge.findMany({ where: { encounterId: { in: ids } }, select: { encounterId: true, tarifaCents: true, cubreArsCents: true, pacientePagaCents: true } }),
      factDb().factGlosa.findMany({ where: { encounterId: { in: ids } }, select: { encounterId: true, amountCents: true, status: true } }),
      instDb().instClaimGrant.findMany({ where: { institutionId: c.institution.id, instUserId: c.user.id, revokedAt: null }, select: { doctorId: true, affiliationId: true } }),
    ]);
    const affiliations = await instDb().instAffiliation.findMany({ where: { institutionId: c.institution.id, status: "activa" }, select: { id: true, doctorId: true } });
    const active = new Map(affiliations.map((a) => [a.id, a.doctorId]));
    const granted = new Set(grants.filter((g) => g.affiliationId && active.get(g.affiliationId) === g.doctorId).map((g) => g.doctorId));
    const conf = granted.size ? await instAcceptedConfidentiality(c.user.id) : false;
    const byEnc = new Map(links.map((l) => [l.encounterId, l]));
    res.json({
      encounters: encs.map((e) => ({
        id: e.id, number: e.number, doctorId: byEnc.get(e.id)!.doctorId, serviceDate: e.serviceDate, status: e.status, arsId: e.arsId, type: e.type,
        totals: sumCharges(charges.filter((x) => x.encounterId === e.id)),
        glosas: glosas.filter((g) => g.encounterId === e.id).map((g) => ({ amountCents: g.amountCents, status: g.status })),
        canClaim: conf && granted.has(byEnc.get(e.id)!.doctorId),
      })),
    });
  }));

  // ----- reclamaciones con diagnósticos: SOLO personal nominado y autorizado por el médico -----
  r.get("/facturacion/encuentros/:id/reclamacion", requireInst(), wrap(async (req, res) => {
    guard();
    const { entityId } = await authorizedEncounter(req, String(req.params.id));
    const c = req.inst!;
    const d = await claimData(factDb(), entityId, String(req.params.id));
    const claims = await factDb().factClaim.findMany({ where: { entityId, encounterId: d.encounterId }, orderBy: { createdAt: "desc" }, select: { id: true, encf: true, cubreArsCents: true, createdAt: true } });
    await instAudit(req, c.chainKey, c.snapshot, "inst.claim.viewed", { object: d.encounterId });
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ claim: { ...d, motivo: d.reason ? EXCLUDE_REASON[d.reason] : null }, claims });
  }));
  /** Institution creates the ARS claim for an encounter. */
  r.post("/facturacion/encuentros/:id/reclamacion", requireInst(), wrap(async (req, res) => {
    guard();
    const { entityId } = await authorizedEncounter(req, String(req.params.id));
    const c = req.inst!;
    const cl = await createClaim(factDb(), entityId, String(req.params.id), `institution:${c.user.id}`);
    await instAudit(req, c.chainKey, c.snapshot, "inst.claim.generated", { object: cl.id, after: { encounterId: String(req.params.id) } });
    res.status(201).json({ claim: { id: cl.id, cubreArsCents: cl.cubreArsCents } });
  }));
  /** Claim PDF. */
  r.get("/facturacion/reclamaciones/:id/pdf", requireInst(), wrap(async (req: Request, res: Response) => {
    guard();
    const cl = await factDb().factClaim.findUnique({ where: { id: String(req.params.id) } });
    if (!cl) throw notFound();
    const { entityId } = await authorizedEncounter(req, cl.encounterId);
    if (cl.entityId !== entityId) throw notFound();
    const c = req.inst!;
    const pdf = await claimPdf(factDb(), entityId, await claimData(factDb(), entityId, cl.encounterId));
    await instAudit(req, c.chainKey, c.snapshot, "inst.claim.downloaded", { object: cl.id });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="reclamacion-${cl.id}.pdf"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.send(pdf);
  }));
  return r;
}

/** Médico: vincula encuentros a la institución y autoriza/revoca a personal nominado. */
export function doctorBillingRouter(): Router {
  const r = Router();
  r.use(requireDoctorAuth, instCsrf);
  const affiliated = async (doctorId: string, institutionId: string) => {
    const a = await instDb().instAffiliation.findFirst({ where: { doctorId, institutionId, status: "activa" } });
    if (!a) throw notFound();
    return a;
  };

  /** Doctor assigns an encounter to an institution. */
  r.put("/encuentros/:encounterId/institucion", wrap(async (req, res) => {
    guard();
    const doctorId = req.auth!.sub;
    const ent = await doctorEntity(doctorId);
    const enc = ent ? await factDb().factEncounter.findFirst({ where: { id: String(req.params.encounterId), entityId: ent.id }, select: { id: true } }) : null;
    if (!enc) throw notFound();
    const institutionId = (req.body ?? {}).institutionId;
    const prev = await instDb().instEncounterLink.findUnique({ where: { encounterId: enc.id } });
    if (institutionId === null) {
      if (prev) await instDb().instEncounterLink.delete({ where: { encounterId: enc.id } });
      if (prev) await instAudit(req, instChainKey(prev.institutionId), docSnap(doctorId), "inst.encounter.unlinked", { object: enc.id });
      return void res.json({ ok: true, institutionId: null });
    }
    if (typeof institutionId !== "string") throw invalid("Institución inválida.");
    await affiliated(doctorId, institutionId);
    await instDb().instEncounterLink.upsert({ where: { encounterId: enc.id }, create: { id: newId("iel"), encounterId: enc.id, institutionId, doctorId }, update: { institutionId } });
    await instAudit(req, instChainKey(institutionId), docSnap(doctorId), "inst.encounter.linked", { object: enc.id });
    res.json({ ok: true, institutionId });
  }));

  /** Institution's claims. */
  r.get("/:institutionId/reclamaciones", wrap(async (req, res) => {
    guard();
    const doctorId = req.auth!.sub;
    const institutionId = String(req.params.institutionId);
    const affiliation = await affiliated(doctorId, institutionId);
    const users = await instDb().instUser.findMany({ where: { institutionId, status: "activo" }, select: { id: true, name: true, role: true, permissions: true }, orderBy: { name: "asc" } });
    const staff = [];
    for (const u of users) {
      const billing = u.role === "owner" || u.permissions.includes("inst.billing.view");
      staff.push({ id: u.id, name: u.name, role: u.role, billing, confidentialityAccepted: await instAcceptedConfidentiality(u.id) });
    }
    const grants = await instDb().instClaimGrant.findMany({ where: { institutionId, doctorId, affiliationId: affiliation.id, revokedAt: null }, select: { id: true, instUserId: true, grantedAt: true, termsVersion: true } });
    res.json({ authorization: { version: INST_CLAIM_AUTH_VERSION, text: INST_CLAIM_AUTH_MD, textHash: INST_CLAIM_AUTH_HASH }, staff: staff.map((s) => ({ ...s, selectable: s.billing && s.confidentialityAccepted })), grants });
  }));

  /** Institution records ARS authorization numbers. */
  r.post("/:institutionId/reclamaciones/autorizaciones", wrap(async (req, res) => {
    guard();
    const doctorId = req.auth!.sub;
    const institutionId = String(req.params.institutionId);
    await affiliated(doctorId, institutionId);
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (b.accept !== true || b.version !== INST_CLAIM_AUTH_VERSION || b.textHash !== INST_CLAIM_AUTH_HASH) throw invalid("Debe aceptar la versión vigente de la autorización.", "AUTH_TERMS_REQUIRED");
    const u = typeof b.instUserId === "string" ? await instDb().instUser.findFirst({ where: { id: b.instUserId, institutionId, status: "activo" } }) : null;
    if (!u) throw notFound();
    if (!(u.role === "owner" || u.permissions.includes("inst.billing.view")) || !(await instAcceptedConfidentiality(u.id)))
      throw invalid("Solo puede seleccionar personal de facturación que haya aceptado el Acuerdo de Confidencialidad.", "STAFF_NOT_ELIGIBLE");
    const g = await grantAffiliationConsent({ id: newId("icg"), institutionId, doctorId, instUserId: u.id, termsVersion: INST_CLAIM_AUTH_VERSION, termsHash: INST_CLAIM_AUTH_HASH, ipHash: hashClientIp(getClientIp(req)), userAgent: String(req.headers["user-agent"] ?? "").slice(0, 300) || null });
    await instAudit(req, instChainKey(institutionId), docSnap(doctorId), "inst.claim_grant.granted", { object: g.id, after: { instUserId: u.id, doctorId, termsVersion: g.termsVersion, termsHash: g.termsHash } });
    res.status(201).json({ grant: { id: g.id } });
  }));

  /** Revocar a una persona (grantId) o a toda la institución ("todas"). Efecto inmediato. */
  r.post("/:institutionId/reclamaciones/autorizaciones/:grantId/revocar", wrap(async (req, res) => {
    guard();
    const doctorId = req.auth!.sub;
    const institutionId = String(req.params.institutionId);
    const all = req.params.grantId === "todas";
    const where = { institutionId, doctorId, revokedAt: null, ...(all ? {} : { id: String(req.params.grantId) }) };
    const rows = await instDb().instClaimGrant.findMany({ where, select: { id: true, instUserId: true } });
    if (!rows.length && !all) throw notFound();
    await instDb().instClaimGrant.updateMany({ where, data: { revokedAt: new Date(), revokedBy: `doctor:${doctorId}` } });
    for (const g of rows) await instAudit(req, instChainKey(institutionId), docSnap(doctorId), "inst.claim_grant.revoked", { object: g.id, after: { instUserId: g.instUserId, doctorId } });
    res.json({ ok: true, revoked: rows.length });
  }));
  return r;
}
