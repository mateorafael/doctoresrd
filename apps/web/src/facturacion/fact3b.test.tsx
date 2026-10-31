import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Encounter } from "./api";
import { BillingTable, deduction } from "./Encuentros";

const enc = (o: Partial<Encounter>): Encounter => ({
  id: "e1", number: 7, patientId: "p", patientName: "Ana Pérez", professionalId: "d", serviceDate: "2026-03-10T16:00:00.000Z", type: "consulta", status: "sin_facturar",
  dxPrimary: null, dxSecondary: [], arsId: "humano", plan: null, authorizationStatus: "pendiente", authorizationNumber: null, notes: [], backfilled: false, lines: [], ...o,
});

describe("Facturación F3B (web)", () => {
  it("Cubre ARS como deducción", () => {
    assert.equal(deduction(120000), "−RD$1,200.00");
    assert.equal(deduction(0), "RD$0.00");
  });
  it("lista precalculada: totales, avisos, casilla solo en confirmables", () => {
    const html = renderToStaticMarkup(
      <BillingTable selected={new Set()} onToggle={() => {}} rows={[
        enc({ calculo: { mode: "ars", tarifaCents: 150000, cubreArsCents: 120000, pacientePagaCents: 30000, flags: ["falta_autorizacion"], confirmable: true, claimable: false } }),
        enc({ id: "e2", number: 8, calculo: { mode: "ars", tarifaCents: 0, cubreArsCents: 0, pacientePagaCents: 0, flags: ["sin_tarifa"], confirmable: false, claimable: false } }),
      ]} />,
    );
    for (const t of ["RD$1,500.00", "−RD$1,200.00", "RD$300.00", "Falta número de autorización", "Sin tarifa", "fact-flag-block", "Ana Pérez"]) assert.ok(html.includes(t), t);
    assert.equal(html.split('type="checkbox"').length - 1, 1);
  });
});
