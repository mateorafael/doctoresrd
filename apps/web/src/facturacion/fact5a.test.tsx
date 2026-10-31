import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AlertBar, FiscalTable } from "./Comprobantes";
import type { FiscalDoc } from "./api";

const d = (o: Partial<FiscalDoc>): FiscalDoc => ({ id: "x", encounterId: "e", kind: "factura", recipient: "paciente", ecfType: "32", amountCents: 30000, status: "aceptado", encf: "E320000000001", issuedAt: "2026-03-10T16:00:00Z", rejectReason: null, attempts: 1, lastError: null, replacesId: null, referencesId: null, createdAt: "2026-03-10T16:00:00Z", ...o });
describe("Facturación F5A (web)", () => {
  it("estados, acciones por rol y errores legibles", () => {
    const rows = [d({}), d({ id: "r", status: "rechazado", rejectReason: "RNC inválido" }), d({ id: "p", status: "pendiente_envio", encf: null, lastError: "SECUENCIA_SIN_CONFIGURAR", attempts: 3 })];
    const own = renderToStaticMarkup(<FiscalTable rows={rows} isOwner onAct={() => {}} />);
    for (const t of ["E320000000001", "Aceptado", "RNC inválido", "Corregir y reemitir", "Nota de crédito", "Anular", "Secuencia de e-NCF pendiente de configurar", "3 intentos"]) assert.ok(own.includes(t), t);
    const staff = renderToStaticMarkup(<FiscalTable rows={rows} isOwner={false} onAct={() => {}} />);
    assert.ok(!staff.includes("Nota de crédito") && !staff.includes("Anular") && staff.includes("Reintentar"));
  });
  it("alerta visible solo si hay algo", () => {
    assert.equal(renderToStaticMarkup(<AlertBar a={{ rechazados: 0, reintentando: 0, configuracionPendiente: 0, total: 0 }} />), "");
    assert.ok(renderToStaticMarkup(<AlertBar a={{ rechazados: 1, reintentando: 0, configuracionPendiente: 2, total: 3 }} />).includes("2 esperando configuración fiscal"));
  });
});
