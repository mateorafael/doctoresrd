/** Fase 6 — rutas de reclamación ARS. Plantillas: solo propietario. Auditoría solo con IDs. */
import type { Request, Response, Router } from "express";
import { ctx, entityOf, factAudit, invalid, notFound, requireOwner, requirePerm, wrap } from "./context";
import { factDb } from "./db";
import { FACT_PERMS } from "./permissions";
import { ATTACH_KINDS, DEFAULT_TITLE, EXCLUDE_REASON, batchCsv, batchPdf, claimData, claimPdf, createBatch, createClaim } from "./claims";

const P = FACT_PERMS;
/** "kind:id" of the acting user, for audit fields. */
const actor = (req: Request) => `${ctx(req).actor.kind}:${ctx(req).actor.id}`;
/** Loads an encounter after a permission check. */
async function encounter(req: Request, perm: string) {
  const e = entityOf(req);
  const enc = await factDb().factEncounter.findFirst({ where: { id: req.params.id, entityId: e.id } });
  if (!enc) throw notFound();
  await requirePerm(req, perm, enc.professionalId);
  return enc;
}
/** Sends a file download. */
const file = (res: Response, type: string, name: string, body: Buffer | string) => {
  res.setHeader("Content-Type", type);
  res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
  res.setHeader("Cache-Control", "private, no-store");
  res.send(body);
};
/** Trimmed text up to max chars, or null. */
const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/** ARS claim routes. */
export function claimRoutes(r: Router): void {
  /** Claim of an encounter. */
  r.get("/encuentros/:id/reclamacion", wrap(async (req, res) => {
    const enc = await encounter(req, P.ver);
    const d = await claimData(factDb(), enc.entityId, enc.id);
    const claims = await factDb().factClaim.findMany({ where: { entityId: enc.entityId, encounterId: enc.id }, orderBy: { createdAt: "desc" }, select: { id: true, batchId: true, encf: true, cubreArsCents: true, createdAt: true } });
    const attachments = await factDb().factClaimAttachment.findMany({ where: { entityId: enc.entityId, encounterId: enc.id }, select: { id: true, kind: true, reference: true, createdAt: true }, orderBy: { createdAt: "asc" } });
    res.json({ reclamable: !d.reason, motivo: d.reason ? EXCLUDE_REASON[d.reason] : null, cubreArsCents: d.totals.cubreArsCents, claims, attachments });
  }));
  /** Creates the claim. */
  r.post("/encuentros/:id/reclamacion", wrap(async (req, res) => {
    const enc = await encounter(req, P.reclamos);
    const c = await createClaim(factDb(), enc.entityId, enc.id, actor(req));
    await factAudit(req, ctx(req), "fact.reclamacion.generada", { object: c.id, after: { encounterId: enc.id, cubreArsCents: c.cubreArsCents } });
    res.status(201).json({ claim: c });
  }));
  /** Claim PDF. */
  r.get("/reclamaciones/:id/pdf", wrap(async (req, res) => {
    const e = entityOf(req);
    const c = await factDb().factClaim.findFirst({ where: { id: req.params.id, entityId: e.id } });
    if (!c) throw notFound();
    req.params.id = c.encounterId;
    await encounter(req, P.ver);
    file(res, "application/pdf", `reclamacion-${c.id}.pdf`, await claimPdf(factDb(), e.id, await claimData(factDb(), e.id, c.encounterId)));
  }));
  /** Attaches a supporting document. */
  r.post("/encuentros/:id/adjuntos", wrap(async (req, res) => {
    const enc = await encounter(req, P.reclamos);
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (typeof b.kind !== "string" || !(b.kind in ATTACH_KINDS)) throw invalid("Tipo de adjunto inválido.");
    const reference = text(b.reference, 200);
    if (!reference) throw invalid("Falta la referencia del adjunto.");
    const a = await factDb().factClaimAttachment.create({ data: { entityId: enc.entityId, encounterId: enc.id, kind: b.kind, reference, createdBy: actor(req) } });
    await factAudit(req, ctx(req), "fact.reclamacion.adjunto", { object: a.id, after: { encounterId: enc.id, kind: a.kind } });
    res.status(201).json({ attachment: { id: a.id, kind: a.kind, reference: a.reference } });
  }));
  /** Removes an attachment. */
  r.delete("/encuentros/:id/adjuntos/:aid", wrap(async (req, res) => {
    const enc = await encounter(req, P.reclamos);
    const n = await factDb().factClaimAttachment.deleteMany({ where: { id: req.params.aid, entityId: enc.entityId, encounterId: enc.id } });
    if (!n.count) throw notFound();
    await factAudit(req, ctx(req), "fact.reclamacion.adjunto_quitado", { object: req.params.aid });
    res.json({ ok: true });
  }));
  /** Claim templates per ARS. */
  r.get("/reclamaciones/plantillas", wrap(async (req, res) => {
    const e = entityOf(req);
    requireOwner(req);
    res.json({ defaultTitle: DEFAULT_TITLE, templates: await factDb().factClaimTemplate.findMany({ where: { entityId: e.id }, select: { arsId: true, title: true, intro: true, footer: true }, orderBy: { arsId: "asc" } }) });
  }));
  /** Saves a claim template. */
  r.put("/reclamaciones/plantillas", wrap(async (req, res) => {
    const e = entityOf(req);
    requireOwner(req);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const arsId = typeof b.arsId === "string" ? b.arsId.trim().slice(0, 60) : "";
    const title = text(b.title, 120) ?? DEFAULT_TITLE;
    const data = { title, intro: text(b.intro, 500), footer: text(b.footer, 300), updatedBy: actor(req) };
    const t = await factDb().factClaimTemplate.upsert({ where: { entityId_arsId: { entityId: e.id, arsId } }, create: { entityId: e.id, arsId, ...data }, update: data });
    await factAudit(req, ctx(req), "fact.reclamacion.plantilla", { object: t.id, after: { arsId } });
    res.json({ template: { arsId, title: t.title, intro: t.intro, footer: t.footer } });
  }));
  /** Claim batches. */
  r.get("/reclamaciones/lotes", wrap(async (req, res) => {
    const e = entityOf(req);
    await requirePerm(req, P.ver);
    const rows = await factDb().factClaimBatch.findMany({ where: { entityId: e.id }, orderBy: { createdAt: "desc" }, take: 100, include: { _count: { select: { claims: true } } } });
    res.json({ batches: rows.map((b) => ({ id: b.id, arsId: b.arsId, period: b.period, cubreArsCents: b.cubreArsCents, included: b._count.claims, excluded: (b.excluded as { number: number; reason: string }[]).map((x) => ({ number: x.number, reason: x.reason, motivo: EXCLUDE_REASON[x.reason] ?? x.reason })), createdAt: b.createdAt })) });
  }));
  /** Creates a monthly batch. */
  r.post("/reclamaciones/lotes", wrap(async (req, res) => {
    const e = entityOf(req);
    await requirePerm(req, P.reclamos);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const out = await createBatch(factDb(), e.id, typeof b.arsId === "string" ? b.arsId : "", typeof b.periodo === "string" ? b.periodo : "", actor(req));
    await factAudit(req, ctx(req), "fact.reclamacion.lote", { object: out.batch.id, after: { arsId: out.batch.arsId, period: out.batch.period, included: out.included, excluded: out.excluded.length } });
    res.status(201).json({ batch: { id: out.batch.id, cubreArsCents: out.batch.cubreArsCents }, included: out.included, excluded: out.excluded.map((x) => ({ number: x.number, reason: x.reason, motivo: EXCLUDE_REASON[x.reason] })) });
  }));
  /** Downloads a batch as PDF or CSV. */
  r.get("/reclamaciones/lotes/:id/:fmt(pdf|csv)", wrap(async (req, res) => {
    const e = entityOf(req);
    await requirePerm(req, P.descargar);
    const id = req.params.id;
    const out = req.params.fmt === "pdf" ? await batchPdf(factDb(), e.id, id) : await batchCsv(factDb(), e.id, id);
    await factAudit(req, ctx(req), "fact.reclamacion.lote_descargado", { object: id, after: { fmt: req.params.fmt } });
    file(res, req.params.fmt === "pdf" ? "application/pdf" : "text/csv; charset=utf-8", `lote-${id}.${req.params.fmt}`, out);
  }));
}
