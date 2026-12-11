/**
 * Recibos internos de pagos AZUL: nunca son comprobantes fiscales.
 * Compliance: el billing web nunca llama DGII ni encola e-CF. La emisión
 * fiscal corresponde exclusivamente a la aplicación de escritorio.
 */
import type { Pay } from "./store";

type InvoiceLine = { description: string; quantity: number; unitCents: number; totalCents: number; itbisCents: number };
type InvoiceDraft = { kind: "receipt"; number: string; lines: InvoiceLine[]; subtotalCents: number; itbisCents: number; totalCents: number };

/** Invoice lines of a payment: plan plus extra auxiliar seats. */
function invoiceLines(p: Pick<Pay, "planCents" | "auxCents" | "auxCount" | "interval">): InvoiceLine[] {
  const per = p.interval === "annual" ? "anual" : "mensual";
  const lines: InvoiceLine[] = [];
  const itbis = (c: number) => Math.round(c * 0.18);
  if (p.planCents > 0) lines.push({ description: `Plan de médico DoctoresRD (${per})`, quantity: 1, unitCents: p.planCents, totalCents: p.planCents, itbisCents: itbis(p.planCents) });
  if (p.auxCount > 0 && p.auxCents > 0) {
    lines.push({ description: `Cuentas de auxiliar (${per})`, quantity: p.auxCount, unitCents: Math.round(p.auxCents / p.auxCount), totalCents: p.auxCents, itbisCents: itbis(p.auxCents) });
  }
  return lines;
}

/** Acuse interno de un pago aprobado; no otorga crédito fiscal. */
export function issueInvoice(p: Pay, _buyerTaxId?: string | null): InvoiceDraft {
  const lines = invoiceLines(p);
  const kind: InvoiceDraft["kind"] = "receipt";
  const day = (p.paidAt ?? new Date()).toISOString().slice(0, 10).replace(/-/g, "");
  const number = `DRD-R-${day}-${p.orderNumber.slice(-8).toUpperCase()}`;
  return { kind, number, lines, subtotalCents: p.subtotalCents, itbisCents: p.itbisCents, totalCents: p.totalCents };
}

/** Acuse interno del reembolso; no es una nota de crédito fiscal. */
export function issueCreditNote(original: Pay, refund: Pay): { kind: "receipt_refund"; number: string; modifies: string | null } {
  return { kind: "receipt_refund", number: `DRD-NC-${refund.orderNumber.slice(-8).toUpperCase()}`, modifies: original.receiptNumber };
}
