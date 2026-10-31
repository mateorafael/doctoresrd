import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MockFiscalProvider, ProviderTimeout } from "../facturacion/fiscal/provider";
import { ecfTypeFor, retentionUntil } from "../facturacion/fiscal/service";

const doc = (encf: string) => ({ encf, ecfType: "32", issuedAt: new Date(), issuer: { taxId: "1", name: "x", address: null }, buyer: { taxId: null, name: null }, amountCents: 100, itbisCents: 0, lines: [] }) as never;
describe("Facturación F5A (unidad)", () => {
  it("mock: aceptación, rechazo y timeout idempotente por e-NCF", async () => {
    const m = new MockFiscalProvider();
    assert.equal((await m.emit(doc("E320000000001"))).status, "aceptado");
    m.script.push("rechazado");
    assert.equal((await m.emit(doc("E320000000002"))).status, "rechazado");
    m.script.push("timeout");
    await assert.rejects(m.emit(doc("E320000000003")), ProviderTimeout);
    assert.equal((await m.emit(doc("E320000000003"))).status, "aceptado");
    assert.equal(m.emissions, 3);
  });
  it("tipo de e-CF solo desde configuración; retención mínima 10 años", () => {
    assert.equal(ecfTypeFor({}, "factura", "paciente"), null);
    assert.equal(ecfTypeFor({ ecfTipoArs: "31" }, "factura", "ars"), "31");
    assert.equal(ecfTypeFor({ ecfTipoArs: "31" }, "nota_credito", "ars"), null);
    assert.equal(retentionUntil({ retencionAnios: 3 }, new Date("2026-01-01")).getUTCFullYear(), 2036);
  });
});
