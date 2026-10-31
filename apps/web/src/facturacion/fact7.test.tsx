import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DashboardView, monthBounds } from "./Dashboard";
import type { Dashboard } from "./api";

const tot = { ingresosBrutosCents: 650000, facturadoArsCents: 360000, cobradoArsCents: 120000, pendienteArsCents: 240000, copagosCents: 90000, particularesCents: 200000, cobradoPacientesCents: 100000, notasCreditoCents: 20000, netoCents: 200000, comprobantesAceptadosCents: 630000, itbisCents: 0 };
const d = (o: Partial<Dashboard>): Dashboard => ({ vista: "todos", desde: "2026-03-01", hasta: "2026-03-31", encuentros: 5, pacientes: 5, totales: tot, cie10: [{ code: "J06.9", description: "", n: 2 }], porArs: [{ arsId: "humano", encuentros: 3, facturadoCents: 360000, cobradoCents: 120000, pendienteCents: 240000 }], serie: [{ fecha: "2026-03-10", arsCents: 450000, particularCents: 0 }], ...o });

describe("Facturación F7 (web)", () => {
  it("dashboard: KPIs por vista, desglose ARS, CIE-10, gráfico y estado vacío", () => {
    const all = renderToStaticMarkup(<DashboardView d={d({})} />);
    for (const t of ["Ingresos brutos", "RD$6,500.00", "Facturado ARS", "Pendiente ARS", "Particulares", "Comprobantes aceptados (neto)", "RD$6,300.00", "Pacientes atendidos", "Desglose por ARS", "humano", "J06.9", "<svg"]) assert.ok(all.includes(t), t);
    const part = renderToStaticMarkup(<DashboardView d={d({ vista: "particular", porArs: [] })} />);
    assert.ok(!part.includes("Facturado ARS") && !part.includes("Copagos") && part.includes("Particulares"));
    assert.ok(renderToStaticMarkup(<DashboardView d={d({ encuentros: 0 })} />).includes("No hay encuentros facturados"));
  });
  it("mes en hora RD", () => {
    assert.deepEqual(monthBounds(new Date("2026-03-01T03:00:00Z")), { desde: "2026-02-01", hasta: "2026-02-28", mes: "2026-02" });
    assert.deepEqual(monthBounds(new Date("2026-04-15T12:00:00Z")), { desde: "2026-04-01", hasta: "2026-04-30", mes: "2026-04" });
  });
});
