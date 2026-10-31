import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CobroBadge, CobrosView, CxcTable } from "./Cobros";
import type { Cobro, Cobros } from "./api";

const led = (o: Partial<Cobro>): Cobro => ({ status: "glosado", color: "rojo", arsPendienteCents: 20000, pacientePendienteCents: 0, glosaAbiertaCents: 20000, glosaAceptadaCents: 0, charges: { cubre: 120000, paciente: 30000 }, ...o });
const noop = () => {};
describe("Facturación F4 (web)", () => {
  it("colores: verde solo todo cobrado, ámbar, rojo, gris", () => {
    assert.ok(renderToStaticMarkup(<CobroBadge c={led({ color: "verde" })} />).includes("Todo cobrado"));
    assert.ok(renderToStaticMarkup(<CobroBadge c={led({ color: "ambar" })} />).includes("Falta cobrar"));
    assert.ok(renderToStaticMarkup(<CobroBadge c={led({})} />).includes("Glosa abierta"));
    assert.ok(renderToStaticMarkup(<CobroBadge c={null} />).includes("Sin confirmar"));
  });
  it("glosa con historial y acciones; pagos listados", () => {
    const d: Cobros = { ledger: led({}), sent: { at: "2026-03-15T16:00:00Z", channel: "portal", reference: "ENV-9" },
      payments: [{ id: "p", payer: "ars", method: "transferencia", amountCents: 100000, paidAt: "2026-04-20T16:00:00Z", reference: null, batch: "L-55" }],
      glosas: [{ id: "g", amountCents: 20000, reason: "No cubierto", status: "abierta", createdAt: "", events: [{ id: "e", fromStatus: null, toStatus: "abierta", note: null, at: "2026-04-20T16:00:00Z" }] }] };
    const h = renderToStaticMarkup(<CobrosView d={d} canPay onPay={noop} onSend={noop} onGlosa={noop} />);
    for (const t of ["RD$1,000.00", "lote L-55", "No cubierto", "Reclamar de nuevo", "Aceptar", "Anular", "ENV-9", "Glosa abierta"]) assert.ok(h.includes(t), t);
    assert.ok(!renderToStaticMarkup(<CobrosView d={d} canPay={false} onPay={noop} onSend={noop} onGlosa={noop} />).includes("Registrar pago"));
  });
  it("CxC por antigüedad con totales", () => {
    const h = renderToStaticMarkup(<CxcTable rows={[{ key: "humano", "0-30": 120000, "31-60": 0, "61-90": 50000, "+90": 0, total: 170000, glosaAbierta: 0, encuentros: 2 }, { key: "pacientes", "0-30": 30000, "31-60": 0, "61-90": 0, "+90": 0, total: 30000, glosaAbierta: 0, encuentros: 1 }]} />);
    for (const t of ["61-90 días", "RD$1,700.00", "RD$2,000.00", "Pacientes"]) assert.ok(h.includes(t), t);
  });
});
