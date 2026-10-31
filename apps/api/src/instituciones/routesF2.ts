/**
 * F2 — afiliación bidireccional médico ↔ institución.
 *  Institución (cookie drd_inst, permiso inst.affiliations.manage):
 *    GET  /instituciones/medicos/buscar?nombre=|exequatur=
 *    GET  /instituciones/afiliaciones        POST /instituciones/afiliaciones (invitar)
 *    PATCH /instituciones/afiliaciones/:id   (sede, departamento, días, horario, consultorio)
 *    POST /instituciones/afiliaciones/:id/aceptar|rechazar|terminar     GET …/:id/historial
 *  Médico (Bearer/cookie de médico):
 *    GET /medico/instituciones/buscar?q=   GET /medico/instituciones/afiliaciones
 *    POST /medico/instituciones/afiliaciones (solicitar)  POST …/:id/aceptar|rechazar|terminar   GET …/:id/historial
 *  Público: GET /instituciones/publico/medico/:doctorId  ("Atiende en:")
 */
import { Router, type Request } from "express";
import type { InstAffiliation, Prisma } from "@prisma/client";
import { requireDoctorAuth } from "../middleware/auth";
import { buildActorSnapshot, type ActorSnapshot } from "../auxiliares/audit";
import { notify } from "../auxiliares/notifications";
import { newId } from "../auxiliares/staff/crypto";
import { instDb } from "./db";
import { instCsrf, requireInst } from "./auth";
import { InstError, instAudit, invalid, notFound, requireInstPerm, text, wrap } from "./common";
import { findDoctor, isListedDoctor, doctorCard, searchDoctors } from "./doctors";
import { instChainKey } from "./permissions";

const OPEN = ["pendiente_medico", "pendiente_institucion", "activa"];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

type Side = { type: "institution" | "doctor"; actorId: string; snapshot: ActorSnapshot };
async function parseDetails(b: Record<string, unknown>, institutionId: string, kind: string): Promise<Prisma.InstAffiliationUpdateInput & Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const db = instDb();
  if ("siteId" in b) {
    if (b.siteId === null) out.siteId = null;
    else if (typeof b.siteId !== "string" || !(await db.instSite.findFirst({ where: { id: b.siteId, institutionId, active: true } }))) throw invalid("Sede inválida.");
    else out.siteId = b.siteId;
  }
  if ("departmentId" in b) {
    if (b.departmentId === null) out.departmentId = null;
    else if (kind !== "hospital") throw invalid("Solo los hospitales tienen departamentos.", "NOT_HOSPITAL");
    else if (typeof b.departmentId !== "string" || !(await db.instDepartment.findFirst({ where: { id: b.departmentId, institutionId } }))) throw invalid("Departamento inválido.");
    else out.departmentId = b.departmentId;
  }
  if ("days" in b) {
    if (!Array.isArray(b.days) || b.days.length > 7 || !b.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) throw invalid("Días inválidos.");
    out.days = [...new Set(b.days as number[])].sort();
  }
  for (const k of ["startTime", "endTime"] as const) if (k in b) { if (b[k] !== null && (typeof b[k] !== "string" || !HHMM.test(b[k] as string))) throw invalid("Horario inválido (HH:MM)."); out[k] = b[k]; }
  const st = (out.startTime ?? b.startTime) as string | undefined, et = (out.endTime ?? b.endTime) as string | undefined;
  if (st && et && st >= et) throw invalid("La hora de salida debe ser posterior a la de entrada.");
  if ("office" in b) { if (b.office === null || b.office === "") out.office = null; else { const o = text(b.office, 60); if (!o) throw invalid("Consultorio inválido."); out.office = o; } }
  return out;
}
async function record(req: Request, a: InstAffiliation, action: string, side: Side, extra: Record<string, unknown> = {}) {
  await instDb().instAffiliationEvent.create({ data: { id: newId("iae"), affiliationId: a.id, action, actorType: side.type, actorId: side.actorId } });
  await instAudit(req, instChainKey(a.institutionId), side.snapshot, `inst.affiliation_${action}`, { object: a.id, after: { doctorId: a.doctorId, institutionId: a.institutionId, ...extra } });
}
const view = (a: InstAffiliation) => ({ id: a.id, institutionId: a.institutionId, doctorId: a.doctorId, status: a.status, initiatedBy: a.initiatedBy, siteId: a.siteId, departmentId: a.departmentId, days: a.days, startTime: a.startTime, endTime: a.endTime, office: a.office, createdAt: a.createdAt, respondedAt: a.respondedAt, endedAt: a.endedAt, endedBy: a.endedBy });
const doctorSide = (req: Request): Side => ({ type: "doctor", actorId: req.auth!.sub, snapshot: buildActorSnapshot({ userId: req.auth!.sub, role: "doctor", name: req.auth!.sub, ownerType: "doctor", ownerId: req.auth!.sub }) });
const instSide = (req: Request): Side => ({ type: "institution", actorId: req.inst!.user.id, snapshot: req.inst!.snapshot });

/** Transición atómica: solo cambia si el estado sigue siendo el esperado (evita carreras). */
async function transition(id: string, from: string[], data: Prisma.InstAffiliationUpdateManyMutationInput) {
  const n = await instDb().instAffiliation.updateMany({ where: { id, status: { in: from } }, data });
  if (!n.count) throw new InstError(409, "INVALID_STATE", "La afiliación ya no está en ese estado.");
  return (await instDb().instAffiliation.findUnique({ where: { id } }))!;
}
async function createOpen(data: Prisma.InstAffiliationUncheckedCreateInput) {
  try {
    return await instDb().instAffiliation.create({ data });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") throw new InstError(409, "ALREADY_OPEN", "Ya existe una afiliación activa o pendiente con este médico.");
    throw e;
  }
}

export function instF2Router(): Router {
  const r = Router();
  r.use(instCsrf);
  r.get("/medicos/buscar", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.affiliations.manage");
    res.json({ doctors: searchDoctors({ name: String(req.query.nombre ?? ""), exequatur: String(req.query.exequatur ?? "") }) });
  }));
  r.get("/afiliaciones", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.affiliations.manage");
    const rows = await instDb().instAffiliation.findMany({ where: { institutionId: req.inst!.institution.id }, orderBy: { createdAt: "desc" }, take: 500 });
    res.json({ affiliations: rows.map((a) => ({ ...view(a), doctor: (() => { const d = findDoctor(a.doctorId); return d ? doctorCard(d) : null; })() })) });
  }));
  r.post("/afiliaciones", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.affiliations.manage");
    const c = req.inst!;
    const d = findDoctor(String(req.body?.doctorId ?? ""));
    if (!isListedDoctor(d)) throw invalid("Médico no encontrado.", "DOCTOR_NOT_FOUND");
    const details = await parseDetails(req.body ?? {}, c.institution.id, c.institution.kind);
    const a = await createOpen({ id: newId("iaf"), institutionId: c.institution.id, doctorId: d.id, status: "pendiente_medico", initiatedBy: "institution", days: [], ...(details as object) });
    await record(req, a, "invited", instSide(req));
    await notify({ recipientType: "doctor", recipientId: d.id, type: "inst_affiliation_invited", payload: { affiliationId: a.id, institutionId: a.institutionId } }).catch(() => undefined);
    res.status(201).json({ affiliation: view(a) });
  }));
  const own = async (req: Request) => {
    const a = await instDb().instAffiliation.findFirst({ where: { id: req.params.id, institutionId: req.inst!.institution.id } });
    if (!a) throw notFound();
    return a;
  };
  r.patch("/afiliaciones/:id", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.affiliations.manage");
    const a = await own(req);
    if (!OPEN.includes(a.status)) throw new InstError(409, "INVALID_STATE", "La afiliación terminó.");
    const data = await parseDetails({ startTime: a.startTime, endTime: a.endTime, ...(req.body ?? {}) }, a.institutionId, req.inst!.institution.kind);
    const u = await instDb().instAffiliation.update({ where: { id: a.id }, data });
    await record(req, u, "updated", instSide(req), { fields: Object.keys(req.body ?? {}).filter((k) => k in data) });
    res.json({ affiliation: view(u) });
  }));
  r.post("/afiliaciones/:id/:accion(aceptar|rechazar|terminar)", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.affiliations.manage");
    const a = await own(req);
    const act = req.params.accion;
    const u =
      act === "terminar"
        ? await transition(a.id, OPEN, { status: "terminada", endedAt: new Date(), endedBy: "institution" })
        : await transition(a.id, ["pendiente_institucion"], { status: act === "aceptar" ? "activa" : "rechazada", respondedAt: new Date() });
    await record(req, u, act === "aceptar" ? "accepted" : act === "rechazar" ? "rejected" : "ended", instSide(req));
    await notify({ recipientType: "doctor", recipientId: a.doctorId, type: `inst_affiliation_${u.status}`, payload: { affiliationId: a.id, institutionId: a.institutionId } }).catch(() => undefined);
    res.json({ affiliation: view(u) });
  }));
  r.get("/afiliaciones/:id/historial", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.affiliations.manage");
    const a = await own(req);
    res.json({ events: await instDb().instAffiliationEvent.findMany({ where: { affiliationId: a.id }, orderBy: { at: "asc" }, select: { action: true, actorType: true, at: true } }) });
  }));
  // Público: "Atiende en:"
  r.get("/publico/medico/:doctorId", wrap(async (req, res) => {
    res.json({ atiendeEn: await publicAffiliations(req.params.doctorId) });
  }));
  r.get("/publico/institucion/:id", wrap(async (req, res) => {
    const i = await instDb().instInstitution.findFirst({ where: { id: req.params.id, status: "aprobada" }, include: { sites: { where: { active: true } }, departments: true, affiliations: { where: { status: "activa" }, take: 200 } } });
    if (!i) throw notFound();
    const docs = i.affiliations.map((a) => findDoctor(a.doctorId)).filter(isListedDoctor).map(doctorCard);
    res.json({ institution: { id: i.id, name: i.name, kind: i.kind, city: i.city, sites: i.sites.map((s) => ({ id: s.id, name: s.name, address: s.address, city: s.city })), departments: i.departments.map((d) => ({ id: d.id, name: d.name })), doctors: docs } });
  }));
  return r;
}

export async function publicAffiliations(doctorId: string) {
  const rows = await instDb().instAffiliation.findMany({ where: { doctorId, status: "activa", institution: { status: "aprobada" } }, include: { institution: { include: { sites: true, departments: true } } }, take: 50 });
  return rows.filter(() => isListedDoctor(findDoctor(doctorId))).map((a) => {
    const site = a.institution.sites.find((s) => s.id === a.siteId && s.active);
    const dep = a.institution.departments.find((d) => d.id === a.departmentId);
    return { institutionId: a.institutionId, name: a.institution.name, kind: a.institution.kind, city: a.institution.city, site: site ? { name: site.name, address: site.address, city: site.city } : null, department: dep?.name ?? null, days: a.days, startTime: a.startTime, endTime: a.endTime, office: a.office };
  });
}

export function doctorInstRouter(): Router {
  const r = Router();
  r.use(requireDoctorAuth, instCsrf);
  r.get("/buscar", wrap(async (req, res) => {
    const q = String(req.query.q ?? "").trim();
    if (q.length < 3) return void res.json({ institutions: [] });
    const rows = await instDb().instInstitution.findMany({ where: { status: "aprobada", name: { contains: q, mode: "insensitive" } }, take: 20, select: { id: true, name: true, kind: true, city: true } });
    res.json({ institutions: rows });
  }));
  r.get("/afiliaciones", wrap(async (req, res) => {
    const rows = await instDb().instAffiliation.findMany({ where: { doctorId: req.auth!.sub }, include: { institution: { select: { id: true, name: true, kind: true, city: true } } }, orderBy: { createdAt: "desc" }, take: 200 });
    res.json({ affiliations: rows.map((a) => ({ ...view(a), institution: a.institution })) });
  }));
  r.post("/afiliaciones", wrap(async (req, res) => {
    const i = await instDb().instInstitution.findFirst({ where: { id: String(req.body?.institutionId ?? ""), status: "aprobada" } });
    if (!i) throw notFound();
    const a = await createOpen({ id: newId("iaf"), institutionId: i.id, doctorId: req.auth!.sub, status: "pendiente_institucion", initiatedBy: "doctor", days: [] });
    await record(req, a, "requested", doctorSide(req));
    res.status(201).json({ affiliation: view(a) });
  }));
  const own = async (req: Request) => {
    const a = await instDb().instAffiliation.findFirst({ where: { id: req.params.id, doctorId: req.auth!.sub } });
    if (!a) throw notFound();
    return a;
  };
  r.post("/afiliaciones/:id/:accion(aceptar|rechazar|terminar)", wrap(async (req, res) => {
    const a = await own(req);
    const act = req.params.accion;
    const u =
      act === "terminar"
        ? await transition(a.id, OPEN, { status: "terminada", endedAt: new Date(), endedBy: "doctor" })
        : await transition(a.id, ["pendiente_medico"], { status: act === "aceptar" ? "activa" : "rechazada", respondedAt: new Date() });
    await record(req, u, act === "aceptar" ? "accepted" : act === "rechazar" ? "rejected" : "ended", doctorSide(req));
    res.json({ affiliation: view(u) });
  }));
  r.get("/afiliaciones/:id/historial", wrap(async (req, res) => {
    const a = await own(req);
    res.json({ events: await instDb().instAffiliationEvent.findMany({ where: { affiliationId: a.id }, orderBy: { at: "asc" }, select: { action: true, actorType: true, at: true } }) });
  }));
  return r;
}
