/**
 * Comprobantes de los cobros AZUL. Mientras DoctoresRD no tenga RNC/e-CF configurado
 * (DRD_ECF_ENABLED=1 y PUBLIC_RNC), se genera un recibo interno numerado. Con e-CF
 * configurado se prepara el documento 31/32 (líneas: plan + auxiliares) y se deja en cola
 * para el motor de facturación; aquí no hay llamadas en vivo a la DGII.
 */
import type { Pay } from "./store";

export type InvoiceLine = { description: string; quantity: number; unitCents: number; totalCents: number; itbisCents: number };
export type InvoiceDraft = { kind: "receipt" | "ecf31" | "ecf32"; number: string; lines: InvoiceLine[]; subtotalCents: number; itbisCents: number; totalCents: number };

export function ecfConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.DRD_ECF_ENABLED === "1" && !!(env.PUBLIC_RNC ?? "").trim();
}

export function invoiceLines(p: Pick<Pay, "planCents" | "auxCents" | "auxCount" | "interval">): InvoiceLine[] {
  const per = p.interval === "annual" ? "anual" : "mensual";
  const lines: InvoiceLine[] = [];
  const itbis = (c: number) => Math.round(c * 0.18);
  if (p.planCents > 0) lines.push({ description: `Plan de médico DoctoresRD (${per})`, quantity: 1, unitCents: p.planCents, totalCents: p.planCents, itbisCents: itbis(p.planCents) });
  if (p.auxCount > 0 && p.auxCents > 0) {
    lines.push({ description: `Cuentas de auxiliar (${per})`, quantity: p.auxCount, unitCents: Math.round(p.auxCents / p.auxCount), totalCents: p.auxCents, itbisCents: itbis(p.auxCents) });
  }
  return lines;
}

/** Emite el comprobante de un pago aprobado. buyerTaxId presente => 31 (crédito fiscal), si no 32 (consumo). */
export function issueInvoice(p: Pay, buyerTaxId?: string | null): InvoiceDraft {
  const lines = invoiceLines(p);
  const kind: InvoiceDraft["kind"] = ecfConfigured() ? (buyerTaxId ? "ecf31" : "ecf32") : "receipt";
  const day = (p.paidAt ?? new Date()).toISOString().slice(0, 10).replace(/-/g, "");
  const number = kind === "receipt" ? `DRD-R-${day}-${p.orderNumber.slice(-8).toUpperCase()}` : `ECF-COLA-${p.orderNumber}`;
  return { kind, number, lines, subtotalCents: p.subtotalCents, itbisCents: p.itbisCents, totalCents: p.totalCents };
}

/** Hook de reembolso: Nota de Crédito e-CF 34 (stub hasta tener e-CF). */
export function issueCreditNote(original: Pay, refund: Pay): { kind: "ecf34" | "receipt_refund"; number: string; modifies: string | null } {
  if (ecfConfigured()) return { kind: "ecf34", number: `ECF34-COLA-${refund.orderNumber}`, modifies: original.receiptNumber };
  return { kind: "receipt_refund", number: `DRD-NC-${refund.orderNumber.slice(-8).toUpperCase()}`, modifies: original.receiptNumber };
}
