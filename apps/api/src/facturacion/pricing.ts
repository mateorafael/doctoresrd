/** Fase 3A — carga datos (póliza, tarifario vigente, catálogo) y aplica el motor puro. */
import type { FactEncounter, FactEncounterLine } from "@prisma/client";
import { calcularEncuentro, type CalcIn, type CalcOut } from "./calc";
import type { Db } from "./db";
import { activePolicyAt, ensurePatientInsurances } from "./insurance";
import { normalize } from "./text";
import { versionAt } from "./tariffs";

type Enc = FactEncounter & { lines: FactEncounterLine[] };
export type Priced = CalcOut & { mode: CalcIn["mode"]; arsId: string | null; plan: string | null; tariffVersionId: string | null; serviceIds: (string | null)[] };

export async function priceEncounter(db: Db, enc: Enc): Promise<Priced> {
  const policies = await ensurePatientInsurances(db, enc.patientId);
  const active = activePolicyAt(policies, enc.serviceDate);
  const expired = !active ? policies.filter((p) => p.active && p.validTo && p.validTo < enc.serviceDate).sort((a, b) => a.priority - b.priority)[0] ?? null : null;
  const policy = enc.billAs === "particular" ? null : active ?? expired;
  const mode: CalcIn["mode"] = policy ? "ars" : "particular";
  const services = await db.factService.findMany({ where: { entityId: enc.entityId } });
  const byId = new Map(services.map((s) => [s.id, s]));
  const byDesc = new Map(services.filter((s) => s.active).map((s) => [s.normalized, s]));
  const version = policy ? await versionAt(db, enc.entityId, policy.arsId, policy.plan ?? null, enc.serviceDate) : null;
  const items = new Map((version?.items ?? []).map((i) => [i.serviceId, i]));
  const lines = [...enc.lines].sort((a, b) => a.position - b.position);
  // Unlinked line: exact normalized description in the catalog (never fuzzy).
  const serviceIds = lines.map((l) => l.serviceId ?? byDesc.get(normalize(l.description))?.id ?? null);
  const out = calcularEncuentro({
    mode,
    insuranceExpired: !!policy && !active,
    authorizationStatus: enc.authorizationStatus as CalcIn["authorizationStatus"],
    authorizationNumber: enc.authorizationNumber,
    lines: lines.map((l, i) => {
      const sid = serviceIds[i];
      const it = sid ? items.get(sid) : undefined;
      return {
        id: l.id, description: l.description, quantity: l.quantity,
        tariff: it ? { priceCents: it.priceCents, coverageBp: it.coverageBp, copayCents: it.copayCents, requiresAuth: it.requiresAuth } : null,
        particularPriceCents: sid ? byId.get(sid)?.particularPriceCents ?? null : null,
        manual: l.manualReason ? { priceCents: l.manualPriceCents, coverageBp: l.manualCoverageBp, copayCents: l.manualCopayCents, reason: l.manualReason } : null,
      };
    }),
  });
  return { ...out, mode, arsId: policy?.arsId ?? null, plan: policy?.plan ?? null, tariffVersionId: version?.id ?? null, serviceIds };
}
