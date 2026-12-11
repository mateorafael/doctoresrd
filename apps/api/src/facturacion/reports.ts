/**
 * Fase 7 — dashboard mensual por entidad y Excel (hojas: Resumen, Detalle, ARS, Particulares, CxC,
 * Glosas, Notas de crédito). Montos en centavos; en Excel se exportan en pesos con 2 decimales.
 * Conciliación: dashboard.comprobantesAceptadosCents = Excel "Resumen" = Σ comprobantes aceptados
 * (facturas − notas de crédito) de los encuentros del periodo.
 */
import { createHash } from "node:crypto";
import type { Db } from "./db";
import { invalid } from "./context";
import { ledgerFor, receivables } from "./payments";
import { monthRange } from "./claims";
import { writeXlsx } from "./xlsx";

const VIEWS = ["todos", "seguro", "particular"] as const;
type View = (typeof VIEWS)[number];
const ACCEPTED = ["aceptado", "aceptado_condicional"];
const RD_MS = 4 * 3_600_000;
/** Dominican calendar date YYYY-MM-DD. */
const rdDate = (d: Date) => new Date(d.getTime() - RD_MS).toISOString().slice(0, 10);

/** Rango por fechas RD (AAAA-MM-DD, ambos inclusive). */
export function dayRange(desde: string, hasta: string): { from: Date; to: Date } {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(desde) || !re.test(hasta)) throw invalid("Fechas inválidas (AAAA-MM-DD).");
  const from = new Date(`${desde}T00:00:00.000-04:00`), to = new Date(new Date(`${hasta}T00:00:00.000-04:00`).getTime() + 86_400_000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) throw invalid("Rango de fechas inválido.");
  if (to.getTime() - from.getTime() > 400 * 86_400_000) throw invalid("Rango máximo: 400 días.");
  return { from, to };
}
/** Validates the report view (todos / ARS / particulares). */
export const parseView = (v: unknown): View => (VIEWS as readonly string[]).includes(String(v)) ? (v as View) : "todos";

/** Loads encounters, payments and documents for a period. */
async function load(db: Db, entityId: string, from: Date, to: Date, view: View) {
  const encs = await db.factEncounter.findMany({
    where: { entityId, serviceDate: { gte: from, lt: to }, status: { notIn: ["sin_facturar", "anulado"] } },
    orderBy: [{ serviceDate: "asc" }, { number: "asc" }],
  });
  const ids = encs.map((e) => e.id);
  const charges = await db.factCharge.findMany({ where: { entityId, encounterId: { in: ids } } });
  const byEnc = new Map<string, typeof charges>();
  for (const c of charges) byEnc.set(c.encounterId, [...(byEnc.get(c.encounterId) ?? []), c]);
  const isArs = (id: string) => (byEnc.get(id) ?? []).some((c) => c.mode === "ars");
  const keep = encs.filter((e) => view === "todos" || (view === "seguro") === isArs(e.id));
  const keepIds = keep.map((e) => e.id);
  const [payments, glosas, docs] = await Promise.all([
    db.factPayment.findMany({ where: { entityId, encounterId: { in: keepIds } } }),
    db.factGlosa.findMany({ where: { entityId, encounterId: { in: keepIds } }, orderBy: { createdAt: "asc" } }),
    db.factFiscalDoc.findMany({ where: { entityId, encounterId: { in: keepIds } }, orderBy: { createdAt: "asc" } }),
  ]);
  return { encs: keep, byEnc, payments, glosas, docs };
}

/** Credit notes count as negative amounts. */
const signed = (d: { kind: string; amountCents: number }) => (d.kind === "nota_credito" ? -d.amountCents : d.amountCents);

/** Dashboard totals for a period. */
export async function dashboard(db: Db, entityId: string, from: Date, to: Date, view: View) {
  const { encs, byEnc, payments, docs } = await load(db, entityId, from, to, view);
  const t = { ingresosBrutosCents: 0, facturadoArsCents: 0, cobradoArsCents: 0, pendienteArsCents: 0, copagosCents: 0, particularesCents: 0, cobradoPacientesCents: 0, notasCreditoCents: 0, netoCents: 0, comprobantesAceptadosCents: 0, itbisCents: 0 };
  const porArs = new Map<string, { arsId: string; encuentros: number; facturadoCents: number; cobradoCents: number; pendienteCents: number }>();
  const serie = new Map<string, { fecha: string; arsCents: number; particularCents: number }>();
  const dx = new Map<string, number>();
  for (const e of encs) {
    const cs = byEnc.get(e.id) ?? [];
    const cubre = cs.reduce((a, c) => a + c.cubreArsCents, 0);
    const copago = cs.filter((c) => c.mode === "ars").reduce((a, c) => a + c.pacientePagaCents, 0);
    const part = cs.filter((c) => c.mode !== "ars").reduce((a, c) => a + c.pacientePagaCents, 0);
    t.ingresosBrutosCents += cubre + copago + part; t.facturadoArsCents += cubre; t.copagosCents += copago; t.particularesCents += part;
    const l = await ledgerFor(db, e.id);
    t.pendienteArsCents += l.arsPendienteCents;
    if (cubre > 0) {
      const k = e.arsId ?? "sin_ars";
      const r = porArs.get(k) ?? { arsId: k, encuentros: 0, facturadoCents: 0, cobradoCents: 0, pendienteCents: 0 };
      r.encuentros++; r.facturadoCents += cubre; r.pendienteCents += l.arsPendienteCents;
      r.cobradoCents += payments.filter((p) => p.encounterId === e.id && p.payer === "ars").reduce((a, p) => a + p.amountCents, 0);
      porArs.set(k, r);
    }
    const f = rdDate(e.serviceDate);
    const s = serie.get(f) ?? { fecha: f, arsCents: 0, particularCents: 0 };
    s.arsCents += cubre + copago; s.particularCents += part; serie.set(f, s);
    for (const c of [e.dxPrimary, ...e.dxSecondary]) if (c) dx.set(c, (dx.get(c) ?? 0) + 1);
  }
  for (const p of payments) {
    if (p.payer === "ars") t.cobradoArsCents += p.amountCents;
    else t.cobradoPacientesCents += p.amountCents;
  }
  for (const d of docs.filter((x) => ACCEPTED.includes(x.status))) {
    t.comprobantesAceptadosCents += signed(d); t.itbisCents += d.kind === "nota_credito" ? -d.itbisCents : d.itbisCents;
    if (d.kind === "nota_credito") t.notasCreditoCents += d.amountCents;
  }
  t.netoCents = t.cobradoArsCents + t.cobradoPacientesCents - t.notasCreditoCents;
  const top = [...dx.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10);
  const names = new Map((await db.factIcd10Code.findMany({ where: { code: { in: top.map((x) => x[0]) } } })).map((c) => [c.code, c.description]));
  return {
    vista: view, desde: rdDate(from), hasta: rdDate(new Date(to.getTime() - 1)),
    totales: t, encuentros: encs.length, pacientes: new Set(encs.map((e) => e.patientId)).size,
    cie10: top.map(([code, n]) => ({ code, description: names.get(code) ?? "", n })),
    porArs: [...porArs.values()].sort((a, b) => b.facturadoCents - a.facturadoCents),
    serie: [...serie.values()],
  };
}

/** Cents to pesos. */
const pesos = (c: number) => Math.round(c) / 100;
/** Neutralizes spreadsheet formulas in a cell. */
const safe = (s: string | null | undefined) => { const v = s ?? ""; return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; };

/** Monthly Excel report. */
export async function monthlyXlsx(db: Db, entityId: string, period: string, view: View = "todos", asOf = new Date()): Promise<Buffer> {
  const { from, to } = monthRange(period);
  const d = await dashboard(db, entityId, from, to, view);
  const { encs, byEnc, glosas, docs } = await load(db, entityId, from, to, view);
  const num = new Map(encs.map((e) => [e.id, e.number]));
  const t = d.totales;
  const resumen: (string | number | null)[][] = [
    ["Periodo", period], ["Vista", view], ["Encuentros", d.encuentros], ["Pacientes atendidos", d.pacientes],
    ["Ingresos brutos (RD$)", pesos(t.ingresosBrutosCents)], ["Facturado ARS (RD$)", pesos(t.facturadoArsCents)], ["Cobrado ARS (RD$)", pesos(t.cobradoArsCents)],
    ["Pendiente ARS (RD$)", pesos(t.pendienteArsCents)], ["Copagos (RD$)", pesos(t.copagosCents)], ["Particulares (RD$)", pesos(t.particularesCents)],
    ["Cobrado pacientes (RD$)", pesos(t.cobradoPacientesCents)], ["Notas de crédito aceptadas (RD$)", pesos(t.notasCreditoCents)], ["Neto (RD$)", pesos(t.netoCents)],
    ["Comprobantes aceptados, neto (RD$)", pesos(t.comprobantesAceptadosCents)], ["ITBIS (RD$)", pesos(t.itbisCents)],
    [], ["CIE-10 frecuentes", "Descripción", "Encuentros"], ...d.cie10.map((x) => [x.code, safe(x.description), x.n]),
  ];
  // Columnas para el reporte de ventas DGII: e-NCF, RNC/cédula, fecha, monto, ITBIS.
  const detalle = [["e-NCF", "Tipo e-CF", "Documento", "Destinatario", "RNC/Cédula comprador", "Fecha comprobante", "Monto (RD$)", "ITBIS (RD$)", "Estado", "Modifica e-NCF", "Encuentro"],
    ...docs.map((x) => [x.encf ?? "", x.ecfType ?? "pendiente de configurar", x.kind, x.recipient, safe(x.buyerTaxId), rdDate(x.issuedAt ?? x.createdAt), pesos(x.amountCents), pesos(x.itbisCents), x.status, docs.find((y) => y.id === x.referencesId)?.encf ?? "", num.get(x.encounterId) ?? null])];
  const ars = [["ARS", "Encuentros", "Facturado (RD$)", "Cobrado (RD$)", "Pendiente (RD$)"], ...d.porArs.map((r) => [r.arsId, r.encuentros, pesos(r.facturadoCents), pesos(r.cobradoCents), pesos(r.pendienteCents)])];
  const part = [["Encuentro", "Fecha", "Monto (RD$)", "e-NCF"], ...encs.filter((e) => !(byEnc.get(e.id) ?? []).some((c) => c.mode === "ars")).map((e) => [e.number, rdDate(e.serviceDate), pesos((byEnc.get(e.id) ?? []).reduce((a, c) => a + c.pacientePagaCents, 0)), docs.find((x) => x.encounterId === e.id && x.kind === "factura" && ACCEPTED.includes(x.status))?.encf ?? ""])];
  const cxc = [["Deudor", "0-30", "31-60", "61-90", "+90", "Total (RD$)", "Glosa abierta (RD$)", "Encuentros"], ...(await receivables(db, entityId, asOf)).map((r: Record<string, number | string>) => [String(r.key), ...["0-30", "31-60", "61-90", "+90", "total", "glosaAbierta"].map((k) => pesos(Number(r[k]))), Number(r.encuentros)])];
  const glo = [["Encuentro", "Fecha", "Monto (RD$)", "Motivo", "Estado"], ...glosas.map((g) => [num.get(g.encounterId) ?? null, rdDate(g.createdAt), pesos(g.amountCents), safe(g.reason), g.status])];
  const nc = [["e-NCF", "Modifica e-NCF", "Fecha", "Monto (RD$)", "ITBIS (RD$)", "Motivo", "Estado", "Encuentro"], ...docs.filter((x) => x.kind === "nota_credito").map((x) => [x.encf ?? "", docs.find((y) => y.id === x.referencesId)?.encf ?? "", rdDate(x.issuedAt ?? x.createdAt), pesos(x.amountCents), pesos(x.itbisCents), safe(x.creditReason), x.status, num.get(x.encounterId) ?? null])];
  return writeXlsx([{ name: "Resumen", rows: resumen }, { name: "Detalle", rows: detalle }, { name: "ARS", rows: ars }, { name: "Particulares", rows: part }, { name: "CxC", rows: cxc }, { name: "Glosas", rows: glo }, { name: "Notas de crédito", rows: nc }]);
}

/** Previous month as YYYY-MM (Dominican time). */
const prevPeriod = (now: Date) => { const d = new Date(now.getTime() - RD_MS); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); };

/** Job: el día 1 (o al arrancar si faltó) genera el Excel del mes anterior por entidad activa. Idempotente. */
export async function monthlyReportTick(db: Db, now = new Date(), only?: string[]): Promise<number> {
  const period = prevPeriod(now);
  let made = 0;
  for (const e of await db.factBillingEntity.findMany({ where: { active: true, ...(only ? { id: { in: only } } : {}) }, select: { id: true } })) {
    if (await db.factMonthlyReport.findUnique({ where: { entityId_period: { entityId: e.id, period } }, select: { id: true } })) continue;
    const file = await monthlyXlsx(db, e.id, period, "todos", now);
    try {
      await db.factMonthlyReport.create({ data: { entityId: e.id, period, file: new Uint8Array(file), sha256: createHash("sha256").update(file).digest("hex"), createdBy: "system" } });
      made++;
    } catch { /* carrera: otro proceso ya lo creó (único entityId+period) */ }
  }
  return made;
}
