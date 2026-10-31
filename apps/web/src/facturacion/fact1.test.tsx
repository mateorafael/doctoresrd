import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { money, parseMoney, PENDING } from "./api";
import { billingEnabled } from "./flag";
import { EncounterTable } from "./FacturacionPage";

describe("Facturación F1 (web)", () => {
  it("flag apagado por defecto", () => assert.equal(billingEnabled(), false));
  it("dinero en centavos enteros", () => {
    assert.equal(money(123456), "RD$1,234.56");
    assert.equal(money(-5), "-RD$0.05");
    assert.equal(money(null), PENDING);
    assert.equal(parseMoney("1,234.5"), 123450);
    assert.equal(parseMoney("1234,50"), 123450);
    assert.equal(parseMoney("333.33"), 33333);
    assert.equal(parseMoney("abc"), null);
    assert.equal(parseMoney("1.234"), null);
  });
  it("tabla de encuentros: tipo, CIE-10, ARS/particular, cantidad no registrada", () => {
    const base = { id: "e", patientId: "p", professionalId: "d", serviceDate: "2026-02-10T14:00:00Z", status: "sin_facturar", authorizationNumber: null, notes: [], backfilled: false };
    const html = renderToStaticMarkup(
      <EncounterTable rows={[
        { ...base, id: "1", number: 1, patientName: "Ana", type: "consulta", dxPrimary: "J06.9", dxSecondary: ["I10"], arsId: "humano", plan: "Plan X", authorizationStatus: "pendiente", lines: [{ id: "l", position: 1, kind: "consulta", description: "Consulta", quantity: 1, quantityRecorded: true, serviceId: null }] },
        { ...base, id: "2", number: 2, patientName: null, type: "farmacia", dxPrimary: null, dxSecondary: [], arsId: null, plan: null, authorizationStatus: "no_requerida", lines: [{ id: "m", position: 1, kind: "medicamento", description: "Ibuprofeno", quantity: 1, quantityRecorded: false, serviceId: null }] },
      ]} />
    );
    for (const t of ["Consulta", "J06.9, I10", "humano · Plan X", "Particular", "Sin CIE-10", "cantidad no registrada", "10/02/2026"]) assert.ok(html.includes(t), t);
  });
});
