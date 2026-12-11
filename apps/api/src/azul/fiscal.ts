/**
 * Fiscal de los cobros AZUL.
 * - Retención ITBIS por el adquirente (DGII Norma General 06-2023, art. 4.a): 2% del monto
 *   facturado (total cobrado, ITBIS incluido) en cada transacción con tarjeta. Es un pago
 *   anticipado de ITBIS que se acredita en el IT-1 del periodo.
 *   (Art. 4.b: si el afiliado no estuviera activo en el RNC se percibe 18% solo en operaciones
 *   > RD$300,000; nuestros cobros nunca llegan a ese umbral, así que aplica 2%.)
 * - Formato 607 (ventas) del periodo con columna adicional de la retención del adquirente.
 */
import type { Pay } from "./store";

const ACQUIRER_ITBIS_RETENTION_RATE = 0.02;

/** Retención del adquirente para un cobro con tarjeta (centavos, sobre el monto facturado). */
export function acquirerRetentionCents(totalCents: number): number {
  return Math.round(Math.abs(totalCents) * ACQUIRER_ITBIS_RETENTION_RATE);
}

/** Normalizes an RNC (9 digits) or cédula (11 digits); null otherwise. */
export function normalizeTaxId(v: unknown): string | null {
  const d = String(v ?? "").replace(/\D/g, "");
  return d.length === 9 || d.length === 11 ? d : null;
}

/** Payments that count for fiscal reports (approved or later refunded). */
const approvedOrRefunded = (p: Pay) => p.status === "approved" || p.status === "refunded";

type AzulTotals = { count: number; subtotalCents: number; itbisCents: number; totalCents: number; itbisRetainedCents: number; itbisNetCents: number };

/** Totales de cobros y reembolsos (aprobados o reembolsados) — el reembolso suma en negativo. */
export function azulTotals(pays: Pay[]): AzulTotals {
  const t = { count: 0, subtotalCents: 0, itbisCents: 0, totalCents: 0, itbisRetainedCents: 0, itbisNetCents: 0 };
  for (const p of pays) {
    if (!approvedOrRefunded(p)) continue;
    t.count++;
    t.subtotalCents += p.subtotalCents;
    t.itbisCents += p.itbisCents;
    t.totalCents += p.totalCents;
    t.itbisRetainedCents += p.itbisRetainedCents ?? 0;
  }
  t.itbisNetCents = t.itbisCents - t.itbisRetainedCents;
  return t;
}

/** "YYYYMM" del pago en hora de RD (UTC-4). */
export function periodOf(d: Date): string {
  const x = new Date(d.getTime() - 4 * 3600_000);
  return `${x.getUTCFullYear()}${String(x.getUTCMonth() + 1).padStart(2, "0")}`;
}
/** Dominican calendar date (UTC-4) as YYYY-MM-DD. */
const ymd = (d: Date) => { const x = new Date(d.getTime() - 4 * 3600_000); return x.toISOString().slice(0, 10).replace(/-/g, ""); };
/** Cents to a "0.00" amount string. */
const money = (c: number) => (c / 100).toFixed(2);

/** Column headers of the DGII 607 (sales) report. */
export const F607_HEADER = [
  "RNC/Cédula", "Tipo Identificación", "Número Comprobante Fiscal", "Número Comprobante Fiscal Modificado", "Tipo de Ingreso",
  "Fecha Comprobante", "Fecha de Retención", "Monto Facturado", "ITBIS Facturado", "ITBIS Retenido por Terceros", "ITBIS Percibido",
  "Retención Renta por Terceros", "ISR Percibido", "Impuesto Selectivo al Consumo", "Otros Impuestos/Tasas", "Monto Propina Legal",
  "Efectivo", "Cheque/Transferencia/Depósito", "Tarjeta Débito/Crédito", "Venta a Crédito", "Bonos o Certificados de Regalo", "Permuta", "Otras Formas de Venta",
  "Retención ITBIS adquirente 2% (NG 06-2023, crédito IT-1)", "e-CF", "Orden",
];

/**
 * 607 del periodo. Columnas oficiales del formato 607 de la DGII; la retención del adquirente va en
 * la columna adicional (no es "ITBIS retenido por terceros" del comprador): se acredita en el IT-1.
 * Tipo de Ingreso 01 = ingresos por operaciones. Pagos manuales por transferencia van en Cheque/Transferencia.
 */
export function build607(pays: Pay[], period: string): { rows: string[][]; totals: AzulTotals } {
  const sel = pays.filter((p) => approvedOrRefunded(p) && p.paidAt && periodOf(p.paidAt) === period)
    .sort((a, b) => a.paidAt!.getTime() - b.paidAt!.getTime());
  const byId = new Map(pays.map((p) => [p.id, p]));
  const rows = sel.map((p) => {
    const tid = p.buyerTaxId ?? "";
    const card = p.itbisRetainedCents !== 0 || p.kind !== "manual";
    const total = money(p.totalCents);
    return [
      tid, tid ? (tid.length === 9 ? "1" : "2") : "", p.receiptNumber ?? "", p.refundOfId ? byId.get(p.refundOfId)?.receiptNumber ?? "" : "", "01",
      ymd(p.paidAt!), p.itbisRetainedCents ? ymd(p.paidAt!) : "", money(p.subtotalCents), money(p.itbisCents), "0.00", "0.00",
      "0.00", "0.00", "0.00", "0.00", "0.00",
      "0.00", card ? "0.00" : total, card ? total : "0.00", "0.00", "0.00", "0.00", "0.00",
      money(p.itbisRetainedCents ?? 0), p.invoiceKind ?? "", p.orderNumber,
    ];
  });
  return { rows, totals: azulTotals(sel) };
}

/** Rows to CSV (quoted cells). */
export function toCsv(rows: string[][]): string {
  const esc = (v: string) => (/[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return "\uFEFF" + rows.map((r) => r.map(esc).join(",")).join("\r\n") + "\r\n";
}
