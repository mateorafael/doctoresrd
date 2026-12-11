/**
 * Reads the patient's ARS (health insurance) data for an encounter.
 */
import type { FactPatientInsurance } from "@prisma/client";
import { INSURERS } from "@doctoresrd/shared";
import type { Db, Tx } from "./db";

/** ARS catalog = the existing shared INSURERS list (nothing invented here). */
export function arsName(arsId: string): string | null {
  return INSURERS.find((i) => i.id === arsId)?.name ?? null;
}

type JsonPolicy = { insurerId?: unknown; insurerName?: unknown; plan?: unknown; policyNumber?: unknown; expiresOn?: unknown };
/** Trimmed non-empty string or null. */
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * First time billing touches a patient, copy Patient.insurances (JSON, kept intact)
 * into fact_patient_insurances (source "patient_json"). Never deletes or edits the JSON.
 */
export async function ensurePatientInsurances(db: Db | Tx, patientId: string): Promise<FactPatientInsurance[]> {
  const have = await db.factPatientInsurance.findMany({ where: { patientId }, orderBy: [{ priority: "asc" }, { createdAt: "asc" }] });
  if (have.length) return have;
  const p = await db.patient.findUnique({ where: { id: patientId }, select: { insurances: true } });
  const list = Array.isArray(p?.insurances) ? (p!.insurances as JsonPolicy[]) : [];
  const rows = list
    .map((x, i) => {
      const arsId = str(x.insurerId);
      if (!arsId) return null;
      const exp = str(x.expiresOn);
      return {
        patientId,
        arsId,
        arsName: str(x.insurerName) ?? arsName(arsId) ?? arsId,
        plan: str(x.plan),
        affiliateNumber: str(x.policyNumber),
        validTo: exp && /^\d{4}-\d{2}-\d{2}$/.test(exp) ? new Date(`${exp}T23:59:59.000-04:00`) : null,
        priority: i + 1,
        source: "patient_json",
      };
    })
    .filter((r): r is NonNullable<typeof r> => !!r);
  if (!rows.length) return [];
  await db.factPatientInsurance.createMany({ data: rows });
  return db.factPatientInsurance.findMany({ where: { patientId }, orderBy: [{ priority: "asc" }, { createdAt: "asc" }] });
}

/** Active policy on a date: active, inside validFrom/validTo, lowest priority wins. */
export function activePolicyAt(list: FactPatientInsurance[], at: Date): FactPatientInsurance | null {
  return (
    list
      .filter((p) => p.active && (!p.validFrom || p.validFrom <= at) && (!p.validTo || p.validTo >= at))
      .sort((a, b) => a.priority - b.priority)[0] ?? null
  );
}
