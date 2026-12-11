/** Fase 5A — comprobantes fiscales: lista, detalle con historial, reintento, reemisión, nota de crédito, anulación, secuencias. */
import type { Request, Router } from "express";
import { ctx, entityOf, factAudit, invalid, notFound, requireOwner, requirePerm, wrap } from "./context";
import { factDb } from "./db";
import { FACT_PERMS } from "./permissions";
import { parseMoneyCents } from "./text";
import { creditNote, enqueueMail, fiscalAlerts, processDoc, reissue, release, voidDoc } from "./fiscal/service";
import { fiscalPdf } from "./fiscal/pdf";
import { processMail } from "./fiscal/delivery";

const P = FACT_PERMS;
/** "kind:id" of the acting user. */
const actorId = (req: Request) => `${ctx(req).actor.kind}:${ctx(req).actor.id}`;
const LIST = { id: true, encounterId: true, kind: true, recipient: true, ecfType: true, amountCents: true, itbisCents: true, status: true, encf: true, trackId: true, issuedAt: true, acceptedAt: true, rejectReason: true, attempts: true, lastError: true, replacesId: true, referencesId: true, releasedAt: true, createdAt: true } as const;
/** Loads a fiscal document after a permission check. */
async function doc(req: Request, perm: string) {
  const e = entityOf(req);
  const d = await factDb().factFiscalDoc.findFirst({ where: { id: req.params.id, entityId: e.id } });
  if (!d) throw notFound();
  const enc = await factDb().factEncounter.findUniqueOrThrow({ where: { id: d.encounterId } });
  await requirePerm(req, perm, enc.professionalId);
  return d;
}

/** Fiscal receipt (comprobante) routes. */
export function fiscalRoutes(r: Router): void {
  /** Lists receipts. */
  r.get("/comprobantes", wrap(async (req, res) => {
    const e = entityOf(req);
    await requirePerm(req, P.ver);
    const where: Record<string, unknown> = { entityId: e.id };
    if (typeof req.query.estado === "string" && req.query.estado) where.status = req.query.estado;
    if (typeof req.query.encuentro === "string" && req.query.encuentro) where.encounterId = req.query.encuentro;
    const docs = await factDb().factFiscalDoc.findMany({ where, select: LIST, orderBy: { createdAt: "desc" }, take: 200 });
    res.json({ docs, alertas: await fiscalAlerts(factDb(), e.id) });
  }));
  /** Receipts needing attention (rejected, pending too long, sequences running out). */
  r.get("/comprobantes/alertas", wrap(async (req, res) => {
    const e = entityOf(req);
    await requirePerm(req, P.ver);
    res.json(await fiscalAlerts(factDb(), e.id));
  }));
  /** One receipt. */
  r.get("/comprobantes/:id", wrap(async (req, res) => {
    const d = await doc(req, P.ver);
    const events = await factDb().factFiscalEvent.findMany({ where: { docId: d.id }, orderBy: { at: "asc" } });
    const replacedBy = await factDb().factFiscalDoc.findFirst({ where: { replacesId: d.id }, select: { id: true, status: true, encf: true } });
    const mails = await factDb().factFiscalMail.findMany({ where: { docId: d.id }, select: { id: true, status: true, attempts: true, lastError: true, sentAt: true, createdAt: true }, orderBy: { createdAt: "asc" } });
    res.json({ doc: { ...d, idempotencyKey: undefined, lockedUntil: undefined, leaseToken: undefined }, events, replacedBy, mails });
  }));
  /** Issues the receipt. */
  r.post("/comprobantes/:id/emitir", wrap(async (req, res) => {
    const d = await doc(req, P.pagos);
    await release(factDb(), d.entityId, d.id);
    const r2 = await processDoc(factDb(), d.id);
    await factAudit(req, ctx(req), "fact.comprobante.emitido", { object: d.id, after: { result: r2 } });
    res.json({ result: r2, doc: await factDb().factFiscalDoc.findUnique({ where: { id: d.id }, select: LIST }) });
  }));
  /** Receipt PDF. */
  r.get("/comprobantes/:id/pdf", wrap(async (req, res) => {
    const d = await doc(req, P.ver);
    const { filename, pdf } = await fiscalPdf(factDb(), d.entityId, d.id);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.send(pdf);
  }));
  /** Signed XML. */
  r.get("/comprobantes/:id/xml", wrap(async (req, res) => {
    const d = await doc(req, P.ver);
    if (!d.signedXml || (d.status !== "aceptado" && d.status !== "aceptado_condicional")) throw invalid("El XML firmado solo se descarga de un comprobante aceptado.", "NO_ACEPTADO");
    res.setHeader("Content-Type", "application/xml");
    res.setHeader("Content-Disposition", `attachment; filename="${d.encf}.xml"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.send(d.signedXml);
  }));
  /** Emails the receipt to the customer. */
  r.post("/comprobantes/:id/enviar-correo", wrap(async (req, res) => {
    const d = await doc(req, P.pagos);
    const m = await enqueueMail(factDb(), d.id, actorId(req), true);
    await factDb().factFiscalMail.updateMany({ where: { id: m.id, status: "pendiente" }, data: { nextAttemptAt: new Date() } }); // Resend Idempotency-Key evita duplicados
    const r2 = await processMail(factDb(), m.id);
    await factAudit(req, ctx(req), "fact.comprobante.correo", { object: d.id, after: { mailId: m.id, result: r2 } });
    res.json({ result: r2, mail: await factDb().factFiscalMail.findUnique({ where: { id: m.id }, select: { id: true, status: true, attempts: true, lastError: true, sentAt: true } }) });
  }));
  /** Retries a failed submission. */
  r.post("/comprobantes/:id/reintentar", wrap(async (req, res) => {
    const d = await doc(req, P.pagos);
    if (d.status !== "pendiente_envio" && d.status !== "enviado") throw invalid("Este comprobante no está en cola.", "NO_EN_COLA");
    await factDb().factFiscalDoc.update({ where: { id: d.id }, data: { nextAttemptAt: new Date() } });
    const r2 = await processDoc(factDb(), d.id);
    await factAudit(req, ctx(req), "fact.comprobante.reintento", { object: d.id, after: { result: r2 } });
    res.json({ result: r2, doc: await factDb().factFiscalDoc.findUnique({ where: { id: d.id }, select: LIST }) });
  }));
  /** Re-issues a rejected receipt with corrected data. */
  r.post("/comprobantes/:id/reemitir", wrap(async (req, res) => {
    const d = await doc(req, P.pagos);
    const b = req.body ?? {};
    const fix: { buyerTaxId?: string | null; buyerName?: string | null } = {};
    if ("buyerTaxId" in b) {
      const t = String(b.buyerTaxId ?? "").replace(/\D/g, "");
      if (t && t.length !== 9 && t.length !== 11) throw invalid("RNC/cédula del comprador inválido (9 u 11 dígitos).");
      fix.buyerTaxId = t || null;
    }
    if ("buyerName" in b) fix.buyerName = typeof b.buyerName === "string" && b.buyerName.trim() ? b.buyerName.trim().slice(0, 150) : null;
    const n = await reissue(factDb(), d.entityId, d.id, fix, actorId(req));
    await factAudit(req, ctx(req), "fact.comprobante.reemitido", { object: d.id, after: { newId: n.id, buyerChanged: Object.keys(fix).length > 0 } });
    res.status(201).json({ doc: { id: n.id, status: n.status } });
  }));
  /** Issues a credit note against a receipt. */
  r.post("/comprobantes/:id/nota-credito", wrap(async (req, res) => {
    requireOwner(req);
    const d = await doc(req, P.ver);
    const amount = parseMoneyCents(String(req.body?.amount ?? ""));
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 300) : "";
    if (amount === null) throw invalid("Monto inválido.");
    if (!reason) throw invalid("Indica el motivo de la nota de crédito.", "MOTIVO_REQUERIDO");
    const n = await creditNote(factDb(), d.entityId, d.id, amount, reason, actorId(req));
    await factAudit(req, ctx(req), "fact.nota_credito.creada", { object: d.id, after: { newId: n.id, amountCents: amount } });
    res.status(201).json({ doc: { id: n.id, status: n.status } });
  }));
  /** Voids a receipt. */
  r.post("/comprobantes/:id/anular", wrap(async (req, res) => {
    requireOwner(req);
    const d = await doc(req, P.ver);
    await voidDoc(factDb(), d.entityId, d.id);
    await factAudit(req, ctx(req), "fact.comprobante.anulado", { object: d.id, before: { status: d.status }, after: { status: "anulado" } });
    res.json({ ok: true });
  }));

  // Secuencias autorizadas de e-NCF (solo propietario)
  r.get("/secuencias", wrap(async (req, res) => {
    const e = entityOf(req);
    requireOwner(req);
    const rows = await factDb().factEcfSequence.findMany({ where: { entityId: e.id }, orderBy: { ecfType: "asc" } });
    res.json({ sequences: rows.map((x) => ({ ...x, next: String(x.next), last: String(x.last) })) });
  }));
  /** Sets the authorized e-NCF sequence range for a type. */
  r.put("/secuencias/:tipo", wrap(async (req, res) => {
    const e = entityOf(req);
    requireOwner(req);
    const t = req.params.tipo;
    if (!/^\d{2}$/.test(t)) throw invalid("Tipo de e-CF inválido (dos dígitos).");
    const num = (v: unknown) => (typeof v === "string" || typeof v === "number") && /^\d{1,10}$/.test(String(v)) ? BigInt(String(v)) : null;
    const from = num(req.body?.desde), to = num(req.body?.hasta);
    if (from === null || to === null || from < 1n || to < from) throw invalid("Rango de secuencia inválido (1 a 10 dígitos).");
    const exp = typeof req.body?.vence === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.body.vence) ? new Date(`${req.body.vence}T23:59:59-04:00`) : null;
    const s = await factDb().factEcfSequence.upsert({ where: { entityId_ecfType: { entityId: e.id, ecfType: t } }, create: { entityId: e.id, ecfType: t, next: from, last: to, expiresAt: exp }, update: { next: from, last: to, expiresAt: exp } });
    await factAudit(req, ctx(req), "fact.secuencia.configurada", { object: s.id, after: { ecfType: t, desde: String(from), hasta: String(to) } });
    res.json({ sequence: { ...s, next: String(s.next), last: String(s.last) } });
  }));
}
