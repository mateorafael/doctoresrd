/** Fase 3B — confirmar encuentros: snapshot inmutable de precios en fact_charges. Idempotente y a prueba de carreras. */
import type { Db } from "./db";
import { priceEncounter } from "./pricing";
import { createInitialDocs } from "./fiscal/service";

type ConfirmResult = { id: string; ok: true; charges: number; cubreArsCents: number; pacientePagaCents: number } | { id: string; ok: false; code: string; flags?: string[] };

/** Confirms an encounter: freezes its calculation so it can be charged and claimed. */
export async function confirmEncounter(db: Db, entityId: string, id: string, by: string): Promise<ConfirmResult> {
  const enc = await db.factEncounter.findFirst({ where: { id, entityId }, include: { lines: true } });
  if (!enc) return { id, ok: false, code: "NOT_FOUND" };
  if (enc.status !== "sin_facturar") return { id, ok: false, code: enc.status === "confirmado" ? "YA_CONFIRMADO" : "NO_CONFIRMABLE" };
  const p = await priceEncounter(db, enc);
  if (!p.confirmable) return { id, ok: false, code: "BLOQUEADO", flags: p.flags };
  const now = new Date();
  try {
    await db.$transaction(async (tx) => {
      // Optimistic lock: nothing changed since it was priced, and still unconfirmed.
      const u = await tx.factEncounter.updateMany({ where: { id, entityId, status: "sin_facturar", updatedAt: enc.updatedAt }, data: { status: "confirmado", confirmedAt: now, confirmedBy: by, arsId: p.mode === "ars" ? p.arsId : null, plan: p.mode === "ars" ? p.plan : null } });
      if (u.count !== 1) throw new Error("CONFLICT");
      await tx.factCharge.createMany({
        data: p.lines.map((l, i) => ({
          entityId, encounterId: id, lineId: l.id!, position: i, serviceId: p.serviceIds[i], description: l.description, quantity: l.quantity,
          mode: p.mode, source: l.source!, arsId: p.arsId, plan: p.plan, tariffVersionId: p.mode === "ars" ? p.tariffVersionId : null,
          unitCents: l.unitCents!, tarifaCents: l.tarifaCents, coverageBp: l.coverageBp ?? 0, copayCents: l.copayCents,
          cubreArsCents: l.cubreArsCents, pacientePagaCents: l.pacientePagaCents, requiresAuth: l.requiresAuth,
          manualReason: enc.lines.find((x) => x.id === l.id)?.manualReason ?? null, confirmedBy: by, confirmedAt: now,
        })),
      });
      // No hay cobro sin comprobante (Fase 5A): pendiente_envio en la misma transacción.
      await createInitialDocs(tx, entityId, id, { cubre: p.cubreArsCents, paciente: p.pacientePagaCents }, by);
    });
  } catch (e) {
    if ((e as Error).message === "CONFLICT" || (e as { code?: string }).code === "P2002") return { id, ok: false, code: "CONFLICTO" };
    throw e;
  }
  return { id, ok: true, charges: p.lines.length, cubreArsCents: p.cubreArsCents, pacientePagaCents: p.pacientePagaCents };
}
