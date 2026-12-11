/** Fase 4 — estado de cobro derivado (puro) y antigüedad de CxC. Montos en centavos. */
type Ledger = {
  confirmed: boolean; sent: boolean;
  cubreArsCents: number; pacientePagaCents: number;
  arsPaidCents: number; patientPaidCents: number;
  /** glosas por estado */
  glosas: { amountCents: number; status: string }[];
};
/** Accounts-receivable view of an encounter (charged, paid, balance, aging). */
export type LedgerOut = {
  status: "sin_facturar" | "confirmado" | "enviado_ars" | "pagado_parcial" | "pagado" | "glosado";
  color: "gris" | "ambar" | "rojo" | "verde";
  arsPendienteCents: number; pacientePendienteCents: number; glosaAbiertaCents: number; glosaAceptadaCents: number;
};

/**
 * Glosa aceptada = pérdida asumida (sale de la CxC). Abierta = rojo. Reclamada o anulada =
 * vuelve a ser cobrable a la ARS (ámbar) hasta que la ARS pague.
 */
export function ledger(l: Ledger): LedgerOut {
  const sum = (s: string) => l.glosas.filter((g) => g.status === s).reduce((a, g) => a + g.amountCents, 0);
  const glosaAbiertaCents = sum("abierta"), glosaAceptadaCents = sum("aceptada");
  const arsPendienteCents = Math.max(0, l.cubreArsCents - l.arsPaidCents - glosaAceptadaCents);
  const pacientePendienteCents = Math.max(0, l.pacientePagaCents - l.patientPaidCents);
  const base = { arsPendienteCents, pacientePendienteCents, glosaAbiertaCents, glosaAceptadaCents };
  if (!l.confirmed) return { ...base, status: "sin_facturar", color: "gris" };
  if (glosaAbiertaCents > 0) return { ...base, status: "glosado", color: "rojo" };
  if (arsPendienteCents === 0 && pacientePendienteCents === 0) return { ...base, status: "pagado", color: "verde" };
  const s = l.arsPaidCents > 0 || l.patientPaidCents > 0 ? "pagado_parcial" : l.sent ? "enviado_ars" : "confirmado";
  return { ...base, status: s, color: "ambar" };
}

/** Aging buckets in days. */
export const BUCKETS = ["0-30", "31-60", "61-90", "+90"] as const;
/** Aging bucket of a balance from its date. */
export function bucket(from: Date, asOf: Date): (typeof BUCKETS)[number] {
  const d = Math.floor((asOf.getTime() - from.getTime()) / 86_400_000);
  return d <= 30 ? "0-30" : d <= 60 ? "31-60" : d <= 90 ? "61-90" : "+90";
}
