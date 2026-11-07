/** Pending/sent credit notes reserve the adjustment; rejected/void notes do not.
 * Matches the existing F5A receivables policy; no tax rate or fiscal meaning changes. */
export const creditNoteEffect = () => ({ kind: "nota_credito", status: { notIn: ["anulado", "rechazado"] } });
