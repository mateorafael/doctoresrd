/**
 * Projects EMR consultations into billing encounters (what was done, for whom,
 * with which ARS), without copying clinical notes into Facturación.
 */
import type { FactBillingEntity, MedicalRecordEntry, Prisma } from "@prisma/client";
import { billingBackfillFrom } from "../config/features";
import { logger } from "../observability/logger";
import { factDb, type Db, type Tx } from "./db";
import { activePolicyAt, ensurePatientInsurances } from "./insurance";

/**
 * Encounter projection (Option A): reads medical_record_entries (read-only, through the
 * shared client so data is decrypted) and creates fact_encounters. Idempotent:
 * anti-join on (sourceKind, sourceEntryId, entityId) + unique constraint. Clinical code
 * never knows about this. Free text (body, diagnosis text) is never copied.
 */

const DOCTOR_TYPES = ["note", "medical_procedure", "dental_procedure", "dental_note"] as const;
type EncounterType = "consulta" | "procedimiento" | "laboratorio" | "farmacia";

type Line = { kind: string; description: string; quantity: number; quantityRecorded: boolean };
type CodedItem = { system?: unknown; code?: unknown };

/** Trimmed string up to max chars ("" otherwise). */
const s = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** CIE-10 codes only (first = principal). */
export function diagnosesOf(data: unknown): { primary: string | null; secondary: string[] } {
  const codes = (data as { codes?: CodedItem[] } | null)?.codes;
  const cie = Array.isArray(codes) ? codes.filter((c) => c?.system === "CIE-10" && typeof c.code === "string").map((c) => String(c.code).trim().toUpperCase()) : [];
  const uniq = [...new Set(cie)].filter(Boolean);
  return { primary: uniq[0] ?? null, secondary: uniq.slice(1, 12) };
}

/** Map one clinical entry → encounter type + lines for a given entity type. Null = not billable. */
export function linesFor(
  entry: Pick<MedicalRecordEntry, "type" | "title" | "data">,
  entityType: string,
  dispensed: Map<number, number> = new Map()
): { type: EncounterType; lines: Line[] } | null {
  const data = (entry.data ?? {}) as Record<string, unknown>;
  if (entityType === "doctor") {
    if (entry.type === "note") return { type: "consulta", lines: [{ kind: "consulta", description: "Consulta", quantity: 1, quantityRecorded: true }] };
    if ((DOCTOR_TYPES as readonly string[]).includes(entry.type)) {
      const d = s(data.procedure) || s(entry.title) || "Procedimiento";
      return { type: "procedimiento", lines: [{ kind: "procedimiento", description: d, quantity: 1, quantityRecorded: true }] };
    }
    return null;
  }
  if (entityType === "laboratory" && entry.type === "lab_order") {
    const tests = Array.isArray(data.tests) ? (data.tests as { name?: unknown }[]) : [];
    const lines = tests.map((t) => s(t?.name)).filter(Boolean).map((n) => ({ kind: "laboratorio", description: n, quantity: 1, quantityRecorded: true }));
    return { type: "laboratorio", lines: lines.length ? lines : [{ kind: "laboratorio", description: "Análisis de laboratorio", quantity: 1, quantityRecorded: true }] };
  }
  if (entityType === "pharmacy" && entry.type === "prescription") {
    const meds = Array.isArray(data.medications) ? (data.medications as Record<string, unknown>[]) : [];
    const lines = meds.map((m, i) => {
      const q = dispensed.get(i);
      return {
        kind: "medicamento",
        description: [s(m?.name), s(m?.concentration, 60), s(m?.form, 60)].filter(Boolean).join(" ") || "Medicamento",
        quantity: q ?? 1,
        quantityRecorded: q !== undefined,
      };
    });
    return { type: "farmacia", lines: lines.length ? lines : [{ kind: "medicamento", description: "Medicamento", quantity: 1, quantityRecorded: false }] };
  }
  return null;
}

/** Next encounter number for the entity (row lock via UPDATE … RETURNING inside the tx). */
async function nextNumber(tx: Tx, entityId: string): Promise<number> {
  const r = await tx.$queryRaw<{ n: number }[]>`UPDATE fact_billing_entities SET "nextNumber" = "nextNumber" + 1, "updatedAt" = now() WHERE id = ${entityId} RETURNING "nextNumber" - 1 AS n`;
  return Number(r[0].n);
}

/** Candidate entry ids not yet projected for this entity (anti-join). */
async function pendingEntryIds(db: Db, e: FactBillingEntity, from: Date, limit: number): Promise<string[]> {
  let rows: { id: string }[];
  if (e.type === "doctor") {
    rows = await db.$queryRaw<{ id: string }[]>`
      SELECT m.id FROM medical_record_entries m
      WHERE m."authorType" = 'doctor' AND m."authorId" = ${e.ownerId}
        AND m.type::text IN ('note','medical_procedure','dental_procedure','dental_note')
        AND m."occurredAt" >= ${from}
        AND NOT EXISTS (SELECT 1 FROM fact_encounters f WHERE f."sourceKind" = 'entry' AND f."sourceEntryId" = m.id AND f."entityId" = ${e.id})
      ORDER BY m."occurredAt" ASC, m.id ASC LIMIT ${limit}`;
  } else {
    const t = e.type === "pharmacy" ? "prescription" : "lab_order";
    rows = await db.$queryRaw<{ id: string }[]>`
      SELECT m.id FROM medical_record_entries m
      WHERE m.type::text = ${t} AND m."fulfilledByFacilityId" = ${e.ownerId}
        AND m."fulfilledAt" >= ${from}
        AND NOT EXISTS (SELECT 1 FROM fact_encounters f WHERE f."sourceKind" = 'entry' AND f."sourceEntryId" = m.id AND f."entityId" = ${e.id})
      ORDER BY m."fulfilledAt" ASC, m.id ASC LIMIT ${limit}`;
  }
  return rows.map((r) => r.id);
}

type ProjectResult = { created: number; skipped: number };

/** Project pending clinical entries of one entity. Safe to run concurrently / repeatedly. */
export async function projectEntity(e: FactBillingEntity, opts: { from?: Date; limit?: number; backfilled?: boolean; db?: Db } = {}): Promise<ProjectResult> {
  const db = opts.db ?? factDb();
  const from = opts.from ?? billingBackfillFrom();
  const res: ProjectResult = { created: 0, skipped: 0 };
  if (!e.active) return res;
  const createdAt = e.createdAt;
  for (;;) {
    const ids = await pendingEntryIds(db, e, from, opts.limit ?? 200);
    if (!ids.length) break;
    const entries = await db.medicalRecordEntry.findMany({ where: { id: { in: ids } } });
    let progressed = 0;
    for (const entry of entries) {
      const dq =
        e.type === "pharmacy"
          ? new Map((await db.dispenseQuantity.findMany({ where: { entryId: entry.id } })).map((d) => [d.medIndex, d.quantity] as const))
          : undefined;
      const mapped = linesFor(entry, e.type, dq);
      const serviceDate = (e.type === "doctor" ? entry.occurredAt : entry.fulfilledAt) ?? entry.occurredAt;
      try {
        await db.$transaction(async (tx) => {
          const pols = await ensurePatientInsurances(tx, entry.patientId);
          const pol = activePolicyAt(pols, serviceDate);
          const notes: string[] = [];
          // Amendments: never double-bill. Original still open → annul it; already confirmed → flag for review.
          if (entry.amendsEntryId) {
            const orig = await tx.factEncounter.findFirst({ where: { entityId: e.id, sourceKind: "entry", sourceEntryId: entry.amendsEntryId } });
            if (orig && orig.status === "sin_facturar") {
              await tx.factEncounter.update({ where: { id: orig.id }, data: { status: "anulado", notes: { push: "Reemplazado por una enmienda de la entrada clínica." } } });
            } else if (orig && orig.status !== "anulado") {
              notes.push(`Enmienda de la entrada del encuentro #${orig.number}, que ya estaba confirmado: revisar posible duplicado.`);
              await tx.factEncounter.update({ where: { id: orig.id }, data: { notes: { push: "La entrada clínica fue enmendada después de confirmar: revisar." } } });
            }
          }
          const dx = diagnosesOf(entry.data);
          const data: Prisma.FactEncounterUncheckedCreateInput = {
            entityId: e.id,
            number: await nextNumber(tx, e.id),
            patientId: entry.patientId,
            professionalId: e.type === "doctor" ? entry.authorId : e.ownerId,
            serviceDate,
            type: mapped ? mapped.type : "otro",
            sourceKind: "entry",
            sourceEntryId: entry.id,
            dxPrimary: dx.primary,
            dxSecondary: dx.secondary,
            // Non-billable source (shouldn't happen given the filter) → recorded as anulado so the anti-join skips it.
            status: mapped ? "sin_facturar" : "anulado",
            insuranceId: pol?.id ?? null,
            arsId: pol?.arsId ?? null,
            plan: pol?.plan ?? null,
            authorizationStatus: pol ? "pendiente" : "no_requerida",
            notes,
            backfilled: opts.backfilled ?? entry.createdAt < createdAt,
            lines: { create: (mapped?.lines ?? []).map((l, i) => ({ ...l, position: i + 1 })) },
          };
          await tx.factEncounter.create({ data });
        });
        res.created++;
        progressed++;
      } catch (err) {
        // Unique violation = another worker projected it first → fine (idempotent).
        if ((err as { code?: string }).code === "P2002") {
          res.skipped++;
          progressed++;
          continue;
        }
        logger.warn({ err: (err as { code?: string; name?: string }).code ?? (err as Error).name, entityId: e.id, entryId: entry.id }, "facturacion: projection failed");
      }
    }
    if (!progressed) break;
  }
  return res;
}

/** Job: project every active entity. */
export async function projectAll(db: Db = factDb()): Promise<ProjectResult> {
  const total: ProjectResult = { created: 0, skipped: 0 };
  for (const e of await db.factBillingEntity.findMany({ where: { active: true } })) {
    const r = await projectEntity(e, { db });
    total.created += r.created;
    total.skipped += r.skipped;
  }
  return total;
}
