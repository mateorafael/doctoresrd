/** Fase 7 — dashboard y Excel mensual por entidad. Permisos: dashboards (ver) y descargar (archivos). Auditoría solo con IDs. */
import type { Response, Router } from "express";
import { ctx, entityOf, factAudit, notFound, requirePerm, wrap } from "./context";
import { factDb } from "./db";
import { FACT_PERMS } from "./permissions";
import { monthRange } from "./claims";
import { dashboard, dayRange, monthlyXlsx, parseView } from "./reports";

const P = FACT_PERMS;
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** Sends an Excel file download. */
const file = (res: Response, name: string, body: Buffer) => {
  res.setHeader("Content-Type", XLSX);
  res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
  res.setHeader("Cache-Control", "private, no-store");
  res.send(body);
};
/** Query value as string. */
const q = (v: unknown) => (typeof v === "string" ? v : "");

/** Dashboard and report routes. */
export function reportRoutes(r: Router): void {
  /** Dashboard totals. */
  r.get("/dashboard", wrap(async (req, res) => {
    const e = entityOf(req);
    await requirePerm(req, P.dashboards);
    // Sin fechas: mes en curso (hora RD) en vez de error.
    const today = new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);
    const { from, to } = dayRange(q(req.query.desde) || `${today.slice(0, 8)}01`, q(req.query.hasta) || today);
    res.json(await dashboard(factDb(), e.id, from, to, parseView(req.query.vista)));
  }));
  /** Dashboard as Excel. */
  r.get("/dashboard/excel", wrap(async (req, res) => {
    const e = entityOf(req);
    await requirePerm(req, P.descargar);
    const mes = q(req.query.mes), vista = parseView(req.query.vista);
    monthRange(mes);
    const buf = await monthlyXlsx(factDb(), e.id, mes, vista);
    await factAudit(req, ctx(req), "fact.reporte.excel", { object: `fact_billing_entity:${e.id}`, after: { year: Number(mes.slice(0, 4)), month: Number(mes.slice(5, 7)), vista } });
    file(res, `facturacion-${mes}-${vista}.xlsx`, buf);
  }));
  /** Generated monthly reports. */
  r.get("/reportes/mensuales", wrap(async (req, res) => {
    const e = entityOf(req);
    await requirePerm(req, P.dashboards);
    const rows = await factDb().factMonthlyReport.findMany({ where: { entityId: e.id }, orderBy: { period: "desc" }, take: 36, select: { id: true, period: true, sha256: true, createdAt: true } });
    res.json({ reports: rows });
  }));
  /** Downloads a monthly report. */
  r.get("/reportes/mensuales/:id/xlsx", wrap(async (req, res) => {
    const e = entityOf(req);
    await requirePerm(req, P.descargar);
    const row = await factDb().factMonthlyReport.findFirst({ where: { id: req.params.id, entityId: e.id } });
    if (!row) throw notFound();
    await factAudit(req, ctx(req), "fact.reporte.mensual.descargado", { object: row.id, after: { year: Number(row.period.slice(0, 4)), month: Number(row.period.slice(5, 7)) } });
    file(res, `facturacion-${row.period}.xlsx`, Buffer.from(row.file));
  }));
}
