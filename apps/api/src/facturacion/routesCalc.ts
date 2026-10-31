/** Fase 3A — cálculo por encuentro y ajustes previos a confirmar (autorización, particular, servicio, tarifa manual con motivo). */
import type { Request, Router } from "express";
import { ctx, entityOf, factAudit, FactError, invalid, notFound, requirePerm, wrap } from "./context";
import { factDb } from "./db";
import { FACT_PERMS } from "./permissions";
import { priceEncounter } from "./pricing";
import { parseMoneyCents, parsePercentBp } from "./text";

const P = FACT_PERMS;
const AUTH = ["pendiente", "obtenida", "no_requerida"] as const;

async function editable(req: Request) {
  const e = entityOf(req);
  const x = await factDb().factEncounter.findFirst({ where: { id: req.params.id, entityId: e.id }, include: { lines: true } });
  if (!x) throw notFound();
  await requirePerm(req, P.confirmar, x.professionalId);
  if (x.status !== "sin_facturar") throw new FactError(409, "INMUTABLE", "El encuentro ya fue confirmado; corrige con nota de crédito o reverso.");
  return x;
}
const money = (v: unknown, label: string) => {
  if (v === null || v === undefined || v === "") return null;
  const c = parseMoneyCents(String(v));
  if (c === null || c < 0 || c > 1e10) throw invalid(`${label} inválido.`);
  return c;
};

export function calcRoutes(r: Router): void {
  r.get("/encuentros/:id/calculo", wrap(async (req, res) => {
    const e = entityOf(req);
    const x = await factDb().factEncounter.findFirst({ where: { id: req.params.id, entityId: e.id }, include: { lines: true } });
    if (!x) throw notFound();
    await requirePerm(req, P.ver, x.professionalId);
    res.json({ calculo: await priceEncounter(factDb(), x) });
  }));

  r.patch("/encuentros/:id", wrap(async (req, res) => {
    const x = await editable(req);
    const b = req.body ?? {};
    const data: { billAs?: string | null; authorizationStatus?: string; authorizationNumber?: string | null } = {};
    if ("billAs" in b) {
      if (b.billAs !== null && b.billAs !== "particular") throw invalid("billAs inválido.");
      data.billAs = b.billAs;
    }
    if ("authorizationStatus" in b) {
      if (!AUTH.includes(b.authorizationStatus)) throw invalid("Estado de autorización inválido.");
      data.authorizationStatus = b.authorizationStatus;
    }
    if ("authorizationNumber" in b) {
      const n = b.authorizationNumber == null ? null : String(b.authorizationNumber).trim().slice(0, 60) || null;
      data.authorizationNumber = n;
      if (n && !("authorizationStatus" in b)) data.authorizationStatus = "obtenida";
    }
    const u = await factDb().factEncounter.update({ where: { id: x.id }, data, include: { lines: true } });
    await factAudit(req, ctx(req), "fact.encuentro.editado", {
      object: `fact_encounter:${x.id}`,
      before: { billAs: x.billAs, authorizationStatus: x.authorizationStatus, hasAuthNumber: !!x.authorizationNumber },
      after: { billAs: u.billAs, authorizationStatus: u.authorizationStatus, hasAuthNumber: !!u.authorizationNumber },
    });
    res.json({ encounter: u, calculo: await priceEncounter(factDb(), u) });
  }));

  r.patch("/encuentros/:id/lineas/:lineId", wrap(async (req, res) => {
    const x = await editable(req);
    const line = x.lines.find((l) => l.id === req.params.lineId);
    if (!line) throw notFound();
    const b = req.body ?? {};
    const data: Record<string, unknown> = {};
    if ("serviceId" in b) {
      if (b.serviceId !== null && !(await factDb().factService.findFirst({ where: { id: String(b.serviceId), entityId: x.entityId } }))) throw invalid("Servicio inválido.");
      data.serviceId = b.serviceId;
    }
    if ("manual" in b) {
      if (b.manual === null) Object.assign(data, { manualPriceCents: null, manualCoverageBp: null, manualCopayCents: null, manualReason: null });
      else {
        const m = b.manual ?? {};
        const reason = typeof m.reason === "string" ? m.reason.trim().slice(0, 300) : "";
        if (!reason) throw invalid("La tarifa manual requiere un motivo.", "MOTIVO_REQUERIDO");
        const price = money(m.price, "Tarifa");
        const cov = m.coverage === null || m.coverage === undefined || m.coverage === "" ? null : parsePercentBp(String(m.coverage), "percent");
        if (m.coverage != null && m.coverage !== "" && (cov === null || cov > 10000)) throw invalid("Cobertura inválida.");
        if (price === null && cov === null) throw invalid("Indica la tarifa o la cobertura.");
        Object.assign(data, { manualPriceCents: price, manualCoverageBp: cov, manualCopayCents: money(m.copay, "Copago"), manualReason: reason });
      }
    }
    await factDb().factEncounterLine.update({ where: { id: line.id }, data });
    const u = await factDb().factEncounter.findUniqueOrThrow({ where: { id: x.id }, include: { lines: true } });
    const nl = u.lines.find((l) => l.id === line.id)!;
    // Motivo is free text: never audited (could contain PII); only amounts and ids.
    await factAudit(req, ctx(req), "fact.linea.ajustada", {
      object: `fact_encounter_line:${line.id}`,
      before: { serviceId: line.serviceId, manualPriceCents: line.manualPriceCents, manualCoverageBp: line.manualCoverageBp, manualCopayCents: line.manualCopayCents },
      after: { serviceId: nl.serviceId, manualPriceCents: nl.manualPriceCents, manualCoverageBp: nl.manualCoverageBp, manualCopayCents: nl.manualCopayCents },
    });
    res.json({ encounter: u, calculo: await priceEncounter(factDb(), u) });
  }));
}
