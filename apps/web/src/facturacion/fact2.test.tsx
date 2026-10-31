import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { pct, type ImportRow } from "./api";
import { ImportRows } from "./Tarifarios";

describe("Facturación F2 (web)", () => {
  it("porcentaje desde puntos básicos", () => {
    assert.equal(pct(8000), "80%");
    assert.equal(pct(7050), "70.50%");
    assert.equal(pct(null), "pendiente de configurar");
  });
  it("bandeja: sugerencia con %, acciones solo en filas a revisar, cambios de tarifa", () => {
    const base = { coverageBp: 8000, copayCents: null, requiresAuth: null, matchedBy: null, suggestion: null, serviceId: null } as const;
    const rows: ImportRow[] = [
      { ...base, row: 2, code: "P1", description: "Hemograma", priceCents: 50000, status: "ok", serviceId: "s1", matchedBy: "codigo", change: "sube", previousCents: 45000 },
      { ...base, row: 3, code: null, description: "Sonografía pélvica", priceCents: 300000, status: "revisar", suggestion: { serviceId: "s2", description: "Sonografía abdominal", pct: 72 } },
      { ...base, row: 4, code: "X", description: "Algo", priceCents: null, status: "error", error: "Sin tarifa" },
    ];
    const html = renderToStaticMarkup(<ImportRows rows={rows} services={[{ id: "s1", code: "P1", description: "Hemograma completo", kind: "examen", particularPriceCents: null, active: true }]} onResolve={() => {}} />);
    for (const t of ["Hemograma completo", "Sube (antes RD$450.00)", "¿Sonografía abdominal? 72%", "Error: Sin tarifa", "Usar sugerencia", "RD$3,000.00", "80%"]) assert.ok(html.includes(t), t);
    assert.equal(html.split("Descartar").length - 1, 1, "acciones solo en la fila a revisar");
  });
});
