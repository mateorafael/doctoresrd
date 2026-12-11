/** Fase 5A — comprobantes: creación al confirmar, cola con reintentos/backoff, reemisión, notas de crédito, anulación. */
import { randomUUID } from "node:crypto";
import { creditNoteEffect } from "../creditPolicy";
import { moduleLogger } from "../../observability/logger";
import type { Db, Tx } from "../db";
import { FactError, invalid } from "../context";
import { getPatient } from "../../data/accountStore";
import { arsName } from "../insurance";
import { DgiiDataError, type EcfOptions } from "./dgii/xml";
import { fiscalProvider, ProviderTimeout, type EmitInput, type EmitResult } from "./provider";

const CONFIG_CODES = ["TIPO_ECF_SIN_CONFIGURAR", "SECUENCIA_SIN_CONFIGURAR", "TIPO_INGRESOS_SIN_CONFIGURAR", "TIPO_PAGO_SIN_CONFIGURAR",
  "INDICADOR_FACTURACION_SIN_CONFIGURAR", "INDICADOR_BIEN_SERVICIO_SIN_CONFIGURAR", "EMISOR_SIN_RNC", "EMISOR_SIN_DIRECCION", "COMPRADOR_SIN_RNC",
  "SECUENCIA_SIN_VENCIMIENTO", "RFCE_FIRMA_NO_GUARDADA", "ENVIO_SIN_TRACK_REQUIERE_CONCILIACION", "TIPO_ECF_NO_SOPORTADO", "ITBIS_GRAVADO_NO_SOPORTADO", "OPCIONES_DGII_SIN_CONFIGURAR", "ENCF_INVALIDO", "NOTA_SIN_REFERENCIA", "TOTALES_INCONSISTENTES"];
/** Backoff tras el intento n: 1, 5, 15, 60, 240 min; luego cada 6 h (alerta visible desde el 3.º intento). */
const BACKOFF_MIN = [1, 5, 15, 60, 240, 360];
const ALERT_ATTEMPTS = 3;
const MAX_ATTEMPTS = 12;
const LOCK_MS = 120_000;
const log = moduleLogger("fiscal-queue");

type Settings = Record<string, unknown>;
/** Non-empty string or null. */
const s = (v: unknown) => (typeof v === "string" && v ? v : null);
/** e-CF type for a receipt: consumidor final, crédito fiscal or gubernamental. */
export const ecfTypeFor = (st: Settings, kind: string, recipient: string) =>
  kind === "nota_credito" ? s(st.ecfTipoNotaCredito) : recipient === "ars" ? s(st.ecfTipoArs) : s(st.ecfTipoPaciente);
/** 5B: "emitir y enviar automáticamente al confirmar" (por entidad; defecto sí = comportamiento 5A). */
const autoEmit = (st: Settings) => st.emitirAutomatico !== false;
/** Until when a receipt must be kept (DGII retention period). */
export function retentionUntil(st: Settings, from = new Date()): Date {
  const y = Number.isInteger(st.retencionAnios) && (st.retencionAnios as number) >= 10 ? (st.retencionAnios as number) : 10;
  const d = new Date(from); d.setUTCFullYear(d.getUTCFullYear() + y); return d;
}

/** Al confirmar (misma transacción): un comprobante por destinatario con monto > 0. No hay cobro sin comprobante. */
export async function createInitialDocs(tx: Tx, entityId: string, encounterId: string, totals: { cubre: number; paciente: number }, by: string) {
  const e = await tx.factBillingEntity.findUnique({ where: { id: entityId } });
  const st = (e?.settings ?? {}) as Settings;
  const rows = ([["paciente", totals.paciente], ["ars", totals.cubre]] as const).filter(([, a]) => a > 0);
  for (const [recipient, amountCents] of rows)
    await tx.factFiscalDoc.create({ data: {
      entityId, encounterId, kind: "factura", recipient, ecfType: ecfTypeFor(st, "factura", recipient), amountCents,
      idempotencyKey: `${encounterId}:factura:${recipient}:1`, retentionUntil: retentionUntil(st), createdBy: by,
      releasedAt: autoEmit(st) ? new Date() : null,
      events: { create: { to: "pendiente_envio" } },
    } });
  return rows.length;
}

/** Encuentros confirmados antes de 5A sin comprobantes: se generan (idempotente por idempotencyKey). */
export async function backfillDocs(db: Db, entityId: string) {
  const encs = await db.factEncounter.findMany({ where: { entityId, status: { notIn: ["sin_facturar", "anulado"] } }, select: { id: true, confirmedBy: true } });
  const have = new Set((await db.factFiscalDoc.findMany({ where: { entityId, encounterId: { in: encs.map((x) => x.id) } }, select: { encounterId: true } })).map((d) => d.encounterId));
  for (const x of encs.filter((x) => !have.has(x.id))) {
    const ch = await db.factCharge.findMany({ where: { encounterId: x.id } });
    await db.$transaction((tx) => createInitialDocs(tx, entityId, x.id, { cubre: ch.reduce((a, c) => a + c.cubreArsCents, 0), paciente: ch.reduce((a, c) => a + c.pacientePagaCents, 0) }, x.confirmedBy ?? "system")).catch((err) => {
      if ((err as { code?: string }).code !== "P2002") throw err;
    });
  }
}

/** Asigna el siguiente e-NCF de la secuencia autorizada (atómico). null si no hay secuencia o se agotó/venció. */
async function nextEncf(db: Pick<Db, "$queryRaw">, entityId: string, ecfType: string): Promise<string | null> {
  const rows = await db.$queryRaw<{ n: bigint }[]>`
    UPDATE fact_ecf_sequences SET next = next + 1, "updatedAt" = now()
    WHERE "entityId" = ${entityId} AND "ecfType" = ${ecfType} AND next <= last AND ("expiresAt" IS NULL OR "expiresAt" > now())
    RETURNING next - 1 AS n`;
  if (!rows.length) return null;
  return `E${ecfType}${String(rows[0].n).padStart(10, "0")}`;
}

/** Builds the provider input from a stored fiscal document. */
async function buildInput(db: Db, docId: string): Promise<EmitInput> {
  const d = await db.factFiscalDoc.findUniqueOrThrow({ where: { id: docId } });
  const ent = await db.factBillingEntity.findUniqueOrThrow({ where: { id: d.entityId } });
  const ch = await db.factCharge.findMany({ where: { encounterId: d.encounterId }, orderBy: { position: "asc" } });
  const pick = (c: (typeof ch)[number]) => (d.recipient === "ars" ? c.cubreArsCents : c.pacientePagaCents);
  let lines = ch.filter((c) => pick(c) > 0).map((c) => ({ description: c.description, quantity: c.quantity, unitCents: Math.round(pick(c) / c.quantity), amountCents: pick(c) }));
  let reference: EmitInput["reference"];
  if (d.kind === "nota_credito") {
    const o = await db.factFiscalDoc.findUniqueOrThrow({ where: { id: d.referencesId! } });
    reference = { encf: o.encf!, issuedAt: o.issuedAt!, reason: d.creditReason ?? "", originalAmountCents: o.amountCents };
    lines = [{ description: "Nota de crédito", quantity: 1, unitCents: d.amountCents, amountCents: d.amountCents }];
  }
  const st = (ent.settings ?? {}) as Settings;
  const seq = await db.factEcfSequence.findUnique({ where: { entityId_ecfType: { entityId: d.entityId, ecfType: d.ecfType! } } });
  const options: EcfOptions = {
    tipoIngresos: s(st.ecfTipoIngresos) ?? "",
    tipoPago: (d.recipient === "ars" ? s(st.ecfTipoPagoArs) ?? "2" : s(st.ecfTipoPagoPaciente) ?? "1"),
    indicadorFacturacion: s(st.ecfIndicadorFacturacion) ?? "",
    indicadorBienoServicio: s(st.ecfBienServicio) ?? "2",
    fechaVencimientoSecuencia: seq?.expiresAt ?? null,
  };
  return {
    options,
    encf: d.encf!, ecfType: d.ecfType!, issuedAt: d.issuedAt!,
    issuer: { taxId: ent.rnc ?? ent.cedula, name: ent.name, address: ent.address },
    buyer: { taxId: d.buyerTaxId, name: d.buyerName }, amountCents: d.amountCents, itbisCents: d.itbisCents, lines, reference,
  };
}

class LeaseLost extends Error {}
type Lease = { id: string; token: string };
/** Every write, including saved XML and event creation, is fenced and row-locked. */
async function leasedWrite(db: Db, lease: Lease, data: Record<string, unknown>, event?: { from: string; to: string; detail?: string | null }) {
  return db.$transaction(async (tx) => {
    const changed = await tx.factFiscalDoc.updateMany({
      where: { id: lease.id, leaseToken: lease.token, lockedUntil: { gt: new Date() } }, data,
    });
    if (changed.count !== 1) throw new LeaseLost();
    if (event) await tx.factFiscalEvent.create({ data: { docId: lease.id, ...event } });
    return tx.factFiscalDoc.findUniqueOrThrow({ where: { id: lease.id } });
  });
}
/** Moves a document to its next state, only if it still holds the lease. */
async function transition(db: Db, lease: Lease, from: string, data: Record<string, unknown>, detail?: string | null) {
  const to = (data.status as string) ?? from;
  await leasedWrite(db, lease, { ...data, lockedUntil: null, leaseToken: null }, from !== to ? { from, to, detail: detail ?? null } : undefined);
}
/** Database fields to update for a provider result. */
function apply(r: EmitResult) {
  return {
    status: r.status, trackId: r.trackId ?? undefined, rejectReason: r.status === "rechazado" ? (r.reason ?? "Rechazado") : null,
    ...(r.signedXml ? { signedXml: r.signedXml } : {}), ...(r.signedRfceXml ? { signedRfceXml: r.signedRfceXml } : {}), ...(r.qrUrl ? { qrUrl: r.qrUrl } : {}), ...(r.securityCode ? { securityCode: r.securityCode } : {}),
    ...(r.status === "aceptado" || r.status === "aceptado_condicional" ? { acceptedAt: new Date() } : {}),
  };
}

/** Procesa un comprobante debido (claim con lock para varias instancias). */
export async function processDoc(db: Db, id: string, now = new Date()): Promise<string> {
  const lease: Lease = { id, token: randomUUID() };
  const claim = await db.factFiscalDoc.updateMany({
    where: { id, status: { in: ["pendiente_envio", "enviado"] }, releasedAt: { not: null }, nextAttemptAt: { lte: now }, OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] },
    data: { lockedUntil: new Date(now.getTime() + LOCK_MS), leaseToken: lease.token },
  });
  if (claim.count !== 1) return "skip";
  let d = await db.factFiscalDoc.findUniqueOrThrow({ where: { id } });
  if (d.leaseToken !== lease.token) return "skip";
  let attempts = d.attempts + 1;
  try {
    const st = ((await db.factBillingEntity.findUnique({ where: { id: d.entityId } }))?.settings ?? {}) as Settings;
    if (!d.ecfType) {
      const t = ecfTypeFor(st, d.kind, d.recipient);
      if (!t) { await transition(db, lease, d.status, { lastError: "TIPO_ECF_SIN_CONFIGURAR", nextAttemptAt: new Date(now.getTime() + 3_600_000) }); return "config"; }
      d = await leasedWrite(db, lease, { ecfType: t });
    }
    if (!d.encf) {
      const enc = await db.factEncounter.findUniqueOrThrow({ where: { id: d.encounterId } });
      const buyer = d.recipient === "ars"
        ? { buyerTaxId: s(((st.arsRnc ?? {}) as Record<string, unknown>)[enc.arsId ?? ""]), buyerName: enc.arsId ? arsName(enc.arsId) : null }
        : { buyerTaxId: getPatient(enc.patientId)?.cedula ?? null, buyerName: getPatient(enc.patientId)?.name ?? null };
      // Allocate and attach the number in ONE transaction: a failed doc write
      // rolls back the increment. Lock the fenced document before the sequence.
      d = await db.$transaction(async (tx) => {
        const held = await tx.factFiscalDoc.updateMany({ where: { id, leaseToken: lease.token, lockedUntil: { gt: new Date() } }, data: { leaseToken: lease.token } });
        if (held.count !== 1) throw new LeaseLost();
        const encf = await nextEncf(tx, d.entityId, d.ecfType!);
        if (!encf) throw new DgiiDataError("SECUENCIA_SIN_CONFIGURAR");
        return tx.factFiscalDoc.update({ where: { id }, data: { encf, issuedAt: now, buyerEmail: d.recipient === "paciente" ? getPatient(enc.patientId)?.email ?? null : null, ...(d.buyerTaxId || d.buyerName ? {} : buyer) } });
      });
    }
    // RFCE is synchronous and has no track endpoint. Once attempted/sent, an
    // uncertain response needs reconciliation, NOT another transmission/signature.
    if (d.status === "enviado" && !d.trackId) {
      await transition(db, lease, d.status, { lastError: "ENVIO_SIN_TRACK_REQUIERE_CONCILIACION", nextAttemptAt: new Date(now.getTime() + 86_400_000) });
      return "reconcile";
    }
    const input = await buildInput(db, id);
    if (d.signedXml) input.signedPayload = { signedXml: d.signedXml, signedRfceXml: d.signedRfceXml, qrUrl: d.qrUrl, securityCode: d.securityCode };
    input.persistSigned = async (payload) => {
      d = await leasedWrite(db, lease, payload);
    };
    input.beforeSend = async (rfce) => {
      d = await leasedWrite(db, lease, {
        lockedUntil: new Date(Date.now() + LOCK_MS),
        ...(rfce ? { status: "enviado" } : {}),
      }, rfce && d.status !== "enviado" ? { from: d.status, to: "enviado", detail: "rfce_intento" } : undefined);
    };
    attempts = d.attempts + 1;
    const p = fiscalProvider();
    const r = d.status === "enviado" && d.trackId ? await p.status(d.trackId, input) : d.kind === "nota_credito" ? await p.creditNote(input) : await p.emit(input);
    // Saved payload is authoritative: no result/status response can replace it.
    const result = apply(r);
    if (d.signedXml) { delete result.signedXml; delete result.signedRfceXml; delete result.qrUrl; delete result.securityCode; }
    await transition(db, lease, d.status, { ...result, attempts, lastError: null, nextAttemptAt: new Date(now.getTime() + (r.status === "enviado" ? 60_000 : 0)) }, r.status === "rechazado" ? "rechazo" : null);
    if ((r.status === "aceptado" || r.status === "aceptado_condicional") && d.recipient === "paciente" && autoEmit(st)) {
      // Fiscal completion is already committed; a mail-queue failure must not
      // attempt another fiscal transition with a released lease.
      await enqueueMail(db, id, "system").catch(() => log.warn({ docId: id }, "accepted document: mail enqueue failed"));
    }
    return r.status;
  } catch (err) {
    if (err instanceof LeaseLost) return "skip";
    try {
      if (err instanceof DgiiDataError) {
        await transition(db, lease, d.status, { lastError: err.code, nextAttemptAt: new Date(now.getTime() + 3_600_000) });
        return "config";
      }
      const code = err instanceof ProviderTimeout ? "TIMEOUT" : "PROVEEDOR_NO_DISPONIBLE";
      const next = new Date(now.getTime() + BACKOFF_MIN[Math.min(attempts - 1, BACKOFF_MIN.length - 1)] * 60_000);
      await transition(db, lease, d.status, { attempts, lastError: attempts >= MAX_ATTEMPTS ? `${code}_AGOTADO` : code, nextAttemptAt: attempts >= MAX_ATTEMPTS ? new Date(now.getTime() + 86_400_000) : next });
      return "retry";
    } catch (writeError) {
      if (writeError instanceof LeaseLost) return "skip";
      throw writeError;
    }
  }
}

let queue: Promise<unknown> = Promise.resolve();
/** Barrido de la cola (serializado en proceso; lock por fila entre instancias). */
export function sweepFiscal(db: Db, now = new Date(), limit = 50): Promise<number> {
  const run = queue.then(async () => {
    const due = await db.factFiscalDoc.findMany({ where: { status: { in: ["pendiente_envio", "enviado"] }, releasedAt: { not: null }, nextAttemptAt: { lte: now } }, select: { id: true }, orderBy: { nextAttemptAt: "asc" }, take: limit });
    let n = 0;
    for (const d of due) if ((await processDoc(db, d.id, now)) !== "skip") n++;
    return n;
  });
  queue = run.catch(() => undefined);
  return run;
}

/** Rechazado → nuevo comprobante que lo reemplaza (con historial); permite corregir datos del comprador. */
export async function reissue(db: Db, entityId: string, id: string, fix: { buyerTaxId?: string | null; buyerName?: string | null }, by: string) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM fact_fiscal_docs WHERE id = ${id} FOR UPDATE`;
    const d = await tx.factFiscalDoc.findFirst({ where: { id, entityId } });
    if (!d) throw new FactError(404, "NOT_FOUND", "No encontrado.");
    if (d.status !== "rechazado") throw new FactError(409, "NO_RECHAZADO", "Solo se reemite un comprobante rechazado.");
    if (await tx.factFiscalDoc.findFirst({ where: { replacesId: d.id } })) throw new FactError(409, "YA_REEMITIDO", "Este comprobante ya fue reemitido.");
    if (d.kind === "nota_credito") await assertCreditCapacity(tx, d.referencesId!, entityId, d.amountCents);
    const st = ((await tx.factBillingEntity.findUnique({ where: { id: entityId } }))?.settings ?? {}) as Settings;
    return tx.factFiscalDoc.create({ data: {
      entityId, encounterId: d.encounterId, kind: d.kind, recipient: d.recipient, ecfType: ecfTypeFor(st, d.kind, d.recipient) ?? d.ecfType,
      buyerTaxId: fix.buyerTaxId !== undefined ? fix.buyerTaxId : d.buyerTaxId, buyerName: fix.buyerName !== undefined ? fix.buyerName : d.buyerName,
      amountCents: d.amountCents, itbisCents: d.itbisCents, referencesId: d.referencesId, creditReason: d.creditReason,
      replacesId: d.id, releasedAt: new Date(), idempotencyKey: `${d.id}:reemision`, retentionUntil: retentionUntil(st), createdBy: by, events: { create: { to: "pendiente_envio", detail: "reemision" } },
    } });
  });
}

/** Rejects a credit note larger than what is left to credit on the original. */
async function assertCreditCapacity(tx: Tx, originalId: string, entityId: string, amountCents: number) {
  await tx.$queryRaw`SELECT id FROM fact_fiscal_docs WHERE id = ${originalId} FOR UPDATE`;
  const original = await tx.factFiscalDoc.findFirst({ where: { id: originalId, entityId, kind: "factura" } });
  if (!original) throw new FactError(404, "NOT_FOUND", "No encontrado.");
  if (!["aceptado", "aceptado_condicional"].includes(original.status)) throw new FactError(409, "NO_ACEPTADO", "Solo se emite nota de crédito sobre un comprobante aceptado.");
  const prev = await tx.factFiscalDoc.aggregate({ where: { referencesId: original.id, ...creditNoteEffect() }, _sum: { amountCents: true } });
  if (!(amountCents > 0) || amountCents + (prev._sum.amountCents ?? 0) > original.amountCents)
    throw invalid("El monto excede lo facturado en el comprobante.", "EXCEDE_COMPROBANTE");
  return original;
}

/** Nota de crédito sobre un comprobante aceptado (solo propietario; verificado en la ruta). */
export async function creditNote(db: Db, entityId: string, id: string, amountCents: number, reason: string, by: string) {
  return db.$transaction(async (tx) => {
    const d = await assertCreditCapacity(tx, id, entityId, amountCents);
    const st = ((await tx.factBillingEntity.findUnique({ where: { id: entityId } }))?.settings ?? {}) as Settings;
    return tx.factFiscalDoc.create({ data: {
      entityId, encounterId: d.encounterId, kind: "nota_credito", recipient: d.recipient, ecfType: ecfTypeFor(st, "nota_credito", d.recipient),
      buyerTaxId: d.buyerTaxId, buyerName: d.buyerName, amountCents, referencesId: d.id, creditReason: reason,
      releasedAt: new Date(), idempotencyKey: `${d.id}:nc:${randomUUID()}`, retentionUntil: retentionUntil(st), createdBy: by, events: { create: { to: "pendiente_envio", detail: "nota_credito" } },
    } });
  });
}

/** Anular: solo comprobantes no aceptados (pendiente o rechazado). Lo aceptado se corrige con nota de crédito. */
export async function voidDoc(db: Db, entityId: string, id: string) {
  const d = await db.factFiscalDoc.findFirst({ where: { id, entityId } });
  if (!d) throw new FactError(404, "NOT_FOUND", "No encontrado.");
  if (!["pendiente_envio", "rechazado"].includes(d.status)) throw new FactError(409, "NO_ANULABLE", "Un comprobante enviado o aceptado se corrige con nota de crédito.");
  const u = await db.factFiscalDoc.updateMany({ where: { id, status: d.status, OR: [{ lockedUntil: null }, { lockedUntil: { lt: new Date() } }] }, data: { status: "anulado" } });
  if (u.count !== 1) throw new FactError(409, "CONFLICTO", "El comprobante se está procesando; intenta de nuevo.");
  await db.factFiscalEvent.create({ data: { docId: id, from: d.status, to: "anulado" } });
  return { ...d, status: "anulado" };
}

/** "Emitir" manual cuando la entidad no emite automáticamente. Idempotente. */
export async function release(db: Db, entityId: string, id: string) {
  const d = await db.factFiscalDoc.findFirst({ where: { id, entityId } });
  if (!d) throw new FactError(404, "NOT_FOUND", "No encontrado.");
  if (d.status !== "pendiente_envio") throw new FactError(409, "YA_EMITIDO", "Solo se emite un comprobante pendiente.");
  if (!d.releasedAt) await db.factFiscalDoc.update({ where: { id }, data: { releasedAt: new Date(), nextAttemptAt: new Date() } });
  return { ...d, releasedAt: d.releasedAt ?? new Date() };
}

/** Encola el correo del comprobante al paciente (idempotente: no duplica uno pendiente o ya enviado salvo reenvío explícito). */
export async function enqueueMail(db: Db, docId: string, by: string, resend = false) {
  const d = await db.factFiscalDoc.findUniqueOrThrow({ where: { id: docId } });
  if (d.recipient !== "paciente") throw new FactError(409, "NO_PACIENTE", "Solo se envía al paciente.");
  if (d.status !== "aceptado" && d.status !== "aceptado_condicional") throw new FactError(409, "NO_ACEPTADO", "Solo se envía un comprobante aceptado.");
  const open = await db.factFiscalMail.findFirst({ where: { docId, status: resend ? "pendiente" : { in: ["pendiente", "enviado"] } } });
  if (open) return open;
  return db.factFiscalMail.create({ data: { entityId: d.entityId, docId, createdBy: by } });
}

/** Alertas visibles: rechazados sin reemitir, reintentos ≥ 3, configuración pendiente. */
export async function fiscalAlerts(db: Db, entityId: string) {
  const [rech, stuck, config] = await Promise.all([
    db.factFiscalDoc.count({ where: { entityId, status: "rechazado", NOT: { id: { in: (await db.factFiscalDoc.findMany({ where: { entityId, replacesId: { not: null } }, select: { replacesId: true } })).map((x) => x.replacesId!) } } } }),
    db.factFiscalDoc.count({ where: { entityId, status: { in: ["pendiente_envio", "enviado"] }, attempts: { gte: ALERT_ATTEMPTS } } }),
    db.factFiscalDoc.count({ where: { entityId, status: "pendiente_envio", lastError: { in: CONFIG_CODES } } }),
  ]);
  return { rechazados: rech, reintentando: stuck, configuracionPendiente: config, total: rech + stuck + config };
}
