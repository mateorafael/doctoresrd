/** Fase 3A — motor de cálculo puro: los 7 casos obligatorios del SPEC + invariantes. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calcularEncuentro, type CalcIn, type CalcLineIn } from "../facturacion/calc";

const L = (o: Partial<CalcLineIn>): CalcLineIn => ({ description: "x", quantity: 1, tariff: null, particularPriceCents: null, manual: null, ...o });
const T = (priceCents: number, coverageBp: number | null, copayCents: number | null = null, requiresAuth: boolean | null = null) => ({ priceCents, coverageBp, copayCents, requiresAuth });
const E = (lines: CalcLineIn[], o: Partial<CalcIn> = {}): CalcIn => ({ mode: "ars", insuranceExpired: false, authorizationStatus: "pendiente", authorizationNumber: null, lines, ...o });
const pair = (r: ReturnType<typeof calcularEncuentro>) => [r.cubreArsCents, r.pacientePagaCents];

describe("Facturación F3A motor de cálculo", () => {
  it("1) 1500.00 al 80% → 1200.00 / 300.00", () => assert.deepEqual(pair(calcularEncuentro(E([L({ tariff: T(150000, 8000) })]))), [120000, 30000]));
  it("2) 2000.00 al 100% con copago 200.00 → 1800.00 / 200.00", () => assert.deepEqual(pair(calcularEncuentro(E([L({ tariff: T(200000, 10000, 20000) })]))), [180000, 20000]));
  it("3) 333.33 al 70% → 233.33 / 100.00 (half-up)", () => assert.deepEqual(pair(calcularEncuentro(E([L({ tariff: T(33333, 7000) })]))), [23333, 10000]));
  it("half-up exacto en .5 y copago mayor que cobertura nunca da negativo", () => {
    assert.deepEqual(pair(calcularEncuentro(E([L({ tariff: T(1, 5000) })]))), [1, 0]); // 0.005 → 0.01
    assert.deepEqual(pair(calcularEncuentro(E([L({ tariff: T(10000, 1000, 50000) })]))), [0, 10000]);
  });
  it("4) particular 1000.00 → 0.00 / 1000.00; precio editable con motivo", () => {
    const r = calcularEncuentro(E([L({ particularPriceCents: 100000, tariff: T(150000, 8000) })], { mode: "particular" }));
    assert.deepEqual([...pair(r), r.confirmable, r.claimable], [0, 100000, true, false]);
    const m = calcularEncuentro(E([L({ particularPriceCents: 100000, manual: { priceCents: 80000, coverageBp: null, copayCents: null, reason: "descuento" } })], { mode: "particular" }));
    assert.deepEqual([...pair(m), m.lines[0].source], [0, 80000, "manual"]);
  });
  it("5) sin tarifa → no confirmable hasta tarifa manual con motivo", () => {
    const r = calcularEncuentro(E([L({})]));
    assert.deepEqual([r.flags, r.confirmable], [["sin_tarifa"], false]);
    const m = calcularEncuentro(E([L({ manual: { priceCents: 150000, coverageBp: 8000, copayCents: null, reason: "tarifa acordada" } })]));
    assert.deepEqual([...pair(m), m.confirmable, m.flags.length], [120000, 30000, true, 0]);
    assert.equal(calcularEncuentro(E([L({ tariff: T(1000, null) })])).flags[0], "cobertura_pendiente");
    assert.equal(calcularEncuentro(E([L({ tariff: T(1000, null) })])).confirmable, false);
    assert.equal(calcularEncuentro(E([L({ particularPriceCents: null })], { mode: "particular" })).confirmable, false);
  });
  it("6) requiere autorización sin número → confirmable, excluido de lotes hasta número o 'no requerida'", () => {
    const line = [L({ tariff: T(150000, 8000, null, true) })];
    const r = calcularEncuentro(E(line));
    assert.deepEqual([r.flags, r.confirmable, r.claimable], [["falta_autorizacion"], true, false]);
    assert.equal(calcularEncuentro(E(line, { authorizationStatus: "obtenida", authorizationNumber: "  " })).claimable, false);
    assert.equal(calcularEncuentro(E(line, { authorizationStatus: "obtenida", authorizationNumber: "A-123" })).claimable, true);
    assert.equal(calcularEncuentro(E(line, { authorizationStatus: "no_requerida" })).claimable, true);
  });
  it("7) 3 líneas mixtas: totales = suma de líneas; cubre + paga = tarifa en cada línea y total", () => {
    const r = calcularEncuentro(E([L({ tariff: T(150000, 8000) }), L({ tariff: T(33333, 7000), quantity: 3 }), L({ tariff: T(200000, 10000, 20000) })]));
    assert.equal(r.lines[1].tarifaCents, 99999);
    assert.equal(r.lines[1].cubreArsCents, 69999); // 699.993 → 699.99
    for (const k of ["tarifaCents", "cubreArsCents", "pacientePagaCents"] as const) assert.equal(r[k], r.lines.reduce((s, l) => s + l[k], 0));
    for (const l of r.lines) assert.equal(l.cubreArsCents + l.pacientePagaCents, l.tarifaCents);
    assert.deepEqual([r.tarifaCents, r.cubreArsCents, r.pacientePagaCents], [449999, 369999, 80000]);
  });
  it("seguro vencido → bloquea confirmación; invariante en 500 casos aleatorios", () => {
    assert.deepEqual(calcularEncuentro(E([L({ tariff: T(1000, 8000) })], { insuranceExpired: true })).flags, ["seguro_vencido"]);
    assert.equal(calcularEncuentro(E([L({ tariff: T(1000, 8000) })], { insuranceExpired: true })).confirmable, false);
    for (let i = 0; i < 500; i++) {
      const r = calcularEncuentro(E([L({ tariff: T(Math.floor(Math.random() * 1e7), Math.floor(Math.random() * 10001), Math.floor(Math.random() * 1e5)), quantity: 1 + (i % 4) })]));
      assert.equal(r.cubreArsCents + r.pacientePagaCents, r.tarifaCents);
      assert.ok(r.cubreArsCents >= 0 && r.pacientePagaCents >= 0);
    }
  });
});
