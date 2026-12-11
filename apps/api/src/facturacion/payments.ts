/**
 * Payments against encounters (patient and ARS), glosas (ARS objections) and
 * payment reminders.
 */
import { creditNoteEffect } from "./creditPolicy";
/** Fase 4 — pagos, envío a ARS, glosas y CxC sobre Postgres. */
import type { Db } from "./db";
import { BUCKETS, bucket, ledger, type LedgerOut } from "./ledger";
import { FactError, invalid } from "./context";

/** Charges, payments and balance of an encounter. */
export async function ledgerFor(db: Db, encounterId: string): Promise<LedgerOut & { charges: { cubre: number; paciente: number } }> {
  const e = await db.factEncounter.findUnique({ where: { id: encounterId } });
  if (!e) throw new FactError(404, "NOT_FOUND", "No encontrado.");
  const [ch, pays, glosas, ncs] = await Promise.all([
    db.factCharge.findMany({ where: { encounterId }, select: { cubreArsCents: true, pacientePagaCents: true } }),
    db.factPayment.findMany({ where: { encounterId }, select: { payer: true, amountCents: true } }),
    db.factGlosa.findMany({ where: { encounterId }, select: { amountCents: true, status: true } }),
    db.factFiscalDoc.findMany({ where: { encounterId, ...creditNoteEffect() }, select: { recipient: true, amountCents: true } }),
  ]);
  // Notas de crédito reducen lo cobrable a cada destinatario (Fase 5A).
  const nc = (r: string) => ncs.filter((x) => x.recipient === r).reduce((a, x) => a + x.amountCents, 0);
  const cubre = ch.reduce((a, c) => a + c.cubreArsCents, 0) - nc("ars"), paciente = ch.reduce((a, c) => a + c.pacientePagaCents, 0) - nc("paciente");
  const paid = (p: string) => pays.filter((x) => x.payer === p).reduce((a, x) => a + x.amountCents, 0);
  const out = ledger({ confirmed: e.status !== "sin_facturar" && e.status !== "anulado", sent: !!e.arsSentAt, cubreArsCents: cubre, pacientePagaCents: paciente, arsPaidCents: paid("ars"), patientPaidCents: paid("paciente"), glosas });
  return { ...out, charges: { cubre, paciente } };
}

/** Recompute and persist the encounter status (never touches sin_facturar / anulado). */
async function syncStatus(db: Db, encounterId: string): Promise<LedgerOut> {
  const l = await ledgerFor(db, encounterId);
  await db.factEncounter.updateMany({ where: { id: encounterId, status: { notIn: ["sin_facturar", "anulado"] } }, data: { status: l.status } });
  return l;
}

const PATIENT_METHODS = ["efectivo", "tarjeta", "transferencia"];
const ARS_METHODS = ["transferencia", "cheque", "otro"];
type PayIn = { payer: "paciente" | "ars"; method: string; amountCents: number; paidAt: Date; reference: string | null; batch: string | null; glosaReason: string | null };

/** Registers a payment (amount can't exceed the open balance). */
export async function registerPayment(db: Db, entityId: string, encounterId: string, p: PayIn, by: string) {
  if (!(p.payer === "paciente" ? PATIENT_METHODS : ARS_METHODS).includes(p.method)) throw invalid("Medio de pago inválido.");
  if (!(p.amountCents >= 0)) throw invalid("Monto inválido.");
  return db.$transaction(async (tx) => {
    // serialize per encounter
    await tx.$queryRaw`SELECT id FROM fact_encounters WHERE id = ${encounterId} FOR UPDATE`;
    const e = await tx.factEncounter.findFirst({ where: { id: encounterId, entityId } });
    if (!e) throw new FactError(404, "NOT_FOUND", "No encontrado.");
    if (e.status === "sin_facturar" || e.status === "anulado") throw new FactError(409, "NO_CONFIRMADO", "Confirma el encuentro antes de registrar pagos.");
    const l = await ledgerFor(tx as Db, encounterId);
    const pending = p.payer === "paciente" ? l.pacientePendienteCents : l.arsPendienteCents - l.glosaAbiertaCents;
    if (p.amountCents > pending) throw new FactError(400, "EXCEDE_SALDO", "El monto excede lo pendiente.");
    if (p.payer === "paciente" && p.amountCents === 0) throw invalid("Monto inválido.");
    const short = p.payer === "ars" ? pending - p.amountCents : 0;
    if (short > 0 && !p.glosaReason) throw new FactError(400, "MOTIVO_GLOSA", "La ARS pagó menos: indica el motivo de la glosa por la diferencia.");
    const pay = p.amountCents > 0 ? await tx.factPayment.create({ data: { entityId, encounterId, payer: p.payer, method: p.method, amountCents: p.amountCents, paidAt: p.paidAt, reference: p.reference, batch: p.batch, createdBy: by } }) : null;
    const glosa = short > 0
      ? await tx.factGlosa.create({ data: { entityId, encounterId, paymentId: pay?.id ?? null, amountCents: short, reason: p.glosaReason!, createdBy: by, events: { create: { toStatus: "abierta", by } } } })
      : null;
    const st = await syncStatus(tx as Db, encounterId);
    return { payment: pay, glosa, ledger: st };
  });
}

const GLOSA_NEXT: Record<string, string[]> = { abierta: ["aceptada", "reclamada", "anulada"], reclamada: ["aceptada", "anulada", "abierta"], aceptada: [], anulada: [] };
/** Resolves a glosa (accepted, contested, recovered) and adjusts the balance. */
export async function resolveGlosa(db: Db, entityId: string, glosaId: string, to: string, note: string | null, by: string) {
  return db.$transaction(async (tx) => {
    const g = await tx.factGlosa.findFirst({ where: { id: glosaId, entityId } });
    if (!g) throw new FactError(404, "NOT_FOUND", "No encontrado.");
    if (!GLOSA_NEXT[g.status]?.includes(to)) throw new FactError(409, "TRANSICION_INVALIDA", `No se puede pasar de ${g.status} a ${to}.`);
    const u = await tx.factGlosa.updateMany({ where: { id: g.id, status: g.status }, data: { status: to } });
    if (u.count !== 1) throw new FactError(409, "CONFLICTO", "La glosa cambió; recarga.");
    await tx.factGlosaEvent.create({ data: { glosaId: g.id, fromStatus: g.status, toStatus: to, note, by } });
    const st = await syncStatus(tx as Db, g.encounterId);
    return { glosa: { ...g, status: to }, encounterId: g.encounterId, ledger: st };
  });
}

/** CxC por ARS (+ pacientes) con antigüedad desde el envío (o la confirmación si no se ha enviado). */
export async function receivables(db: Db, entityId: string, asOf: Date) {
  const encs = await db.factEncounter.findMany({ where: { entityId, status: { in: ["confirmado", "enviado_ars", "pagado_parcial", "glosado"] } }, select: { id: true, arsId: true, arsSentAt: true, confirmedAt: true, serviceDate: true } });
  const rows = new Map<string, Record<string, number>>();
  const add = (k: string, b: string, c: number) => {
    if (c <= 0) return;
    const r = rows.get(k) ?? Object.fromEntries([...BUCKETS, "total", "glosaAbierta", "encuentros"].map((x) => [x, 0]));
    r[b] += c; r.total += c; rows.set(k, r);
  };
  for (const e of encs) {
    const l = await ledgerFor(db, e.id);
    const from = e.arsSentAt ?? e.confirmedAt ?? e.serviceDate;
    if (e.arsId && l.arsPendienteCents > 0) {
      add(e.arsId, bucket(from, asOf), l.arsPendienteCents);
      const r = rows.get(e.arsId)!; r.glosaAbierta += l.glosaAbiertaCents; r.encuentros += 1;
    }
    if (l.pacientePendienteCents > 0) { add("pacientes", bucket(e.confirmedAt ?? e.serviceDate, asOf), l.pacientePendienteCents); rows.get("pacientes")!.encuentros += 1; }
  }
  return [...rows.entries()].map(([k, v]) => ({ key: k, ...v }));
}

/** Recordatorios configurables: confirmados sin enviar > N días; enviados sin cobrar > M días. */
export async function reminders(db: Db, entityId: string, settings: Record<string, unknown>, now: Date) {
  const enviar = num(settings.recordatorioEnvioDias, 7), cobrar = num(settings.recordatorioCobroDias, 45);
  const day = 86_400_000;
  const [porEnviar, porCobrar] = await Promise.all([
    db.factEncounter.findMany({ where: { entityId, status: "confirmado", arsId: { not: null }, arsSentAt: null, confirmedAt: { lt: new Date(now.getTime() - enviar * day) } }, select: { id: true, number: true, arsId: true, confirmedAt: true }, take: 200 }),
    db.factEncounter.findMany({ where: { entityId, status: { in: ["enviado_ars", "pagado_parcial"] }, arsSentAt: { lt: new Date(now.getTime() - cobrar * day) } }, select: { id: true, number: true, arsId: true, arsSentAt: true }, take: 200 }),
  ]);
  return { enviarDias: enviar, cobrarDias: cobrar, porEnviar, porCobrar };
}
/** Positive whole number of days (≤ 365) or the default. */
const num = (v: unknown, d: number) => (Number.isInteger(v) && (v as number) > 0 && (v as number) <= 365 ? (v as number) : d);
