import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bucket, ledger } from "../facturacion/ledger";

const base = { confirmed: true, sent: false, cubreArsCents: 120000, pacientePagaCents: 30000, arsPaidCents: 0, patientPaidCents: 0, glosas: [] as { amountCents: number; status: string }[] };
describe("Facturación F4 — estados y colores", () => {
  it("sin confirmar = gris", () => assert.deepEqual([ledger({ ...base, confirmed: false }).status, ledger({ ...base, confirmed: false }).color], ["sin_facturar", "gris"]));
  it("confirmado → enviado → parcial → pagado", () => {
    assert.equal(ledger(base).status, "confirmado");
    assert.equal(ledger({ ...base, sent: true }).status, "enviado_ars");
    assert.equal(ledger({ ...base, sent: true, patientPaidCents: 30000 }).status, "pagado_parcial");
    assert.equal(ledger({ ...base, sent: true, patientPaidCents: 30000 }).color, "ambar");
    const p = ledger({ ...base, sent: true, patientPaidCents: 30000, arsPaidCents: 120000 });
    assert.deepEqual([p.status, p.color, p.arsPendienteCents], ["pagado", "verde", 0]);
  });
  it("verde solo si TODO cobrado (ARS pagó pero falta paciente = ámbar)", () => assert.equal(ledger({ ...base, arsPaidCents: 120000 }).color, "ambar"));
  it("glosa abierta = rojo; aceptada sale de CxC; reclamada vuelve a ámbar", () => {
    const g = (status: string) => ledger({ ...base, arsPaidCents: 100000, patientPaidCents: 30000, glosas: [{ amountCents: 20000, status }] });
    assert.deepEqual([g("abierta").status, g("abierta").color, g("abierta").glosaAbiertaCents], ["glosado", "rojo", 20000]);
    assert.deepEqual([g("aceptada").status, g("aceptada").color], ["pagado", "verde"]);
    assert.deepEqual([g("reclamada").status, g("reclamada").arsPendienteCents], ["pagado_parcial", 20000]);
  });
  it("antigüedad 0-30/31-60/61-90/+90", () => {
    const d = (n: number) => bucket(new Date(Date.UTC(2026, 0, 1)), new Date(Date.UTC(2026, 0, 1) + n * 86_400_000));
    assert.deepEqual([d(0), d(30), d(31), d(60), d(61), d(90), d(91)], ["0-30", "0-30", "31-60", "31-60", "61-90", "61-90", "+90"]);
  });
});
