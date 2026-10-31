import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { BatchTable, ClaimView } from "./Reclamaciones";

describe("Facturación F6 (web)", () => {
  it("panel de reclamación: monto ARS, motivo de exclusión y adjuntos por referencia", () => {
    const ok = renderToStaticMarkup(<ClaimView c={{ reclamable: true, motivo: null, cubreArsCents: 540000, claims: [{ id: "c", batchId: null, encf: "E310000000001", cubreArsCents: 540000, createdAt: "2026-03-10T16:00:00Z" }], attachments: [{ id: "a", kind: "orden_medica", reference: "Orden 12" }] }} canAct onCreate={() => {}} onPdf={() => {}} onAttach={() => {}} onDetach={() => {}} />);
    for (const t of ["Monto a pagar por la ARS: RD$5,400.00", "Generar reclamación", "E310000000001", "Orden médica: Orden 12", "Agregar adjunto"]) assert.ok(ok.includes(t), t);
    const no = renderToStaticMarkup(<ClaimView c={{ reclamable: false, motivo: "Falta número de autorización", cubreArsCents: 0, claims: [], attachments: [] }} canAct={false} onCreate={() => {}} onPdf={() => {}} onAttach={() => {}} onDetach={() => {}} />);
    assert.ok(no.includes("No reclamable: Falta número de autorización") && !no.includes("Generar reclamación") && !no.includes("Agregar adjunto"));
  });
  it("lotes: no incluidos y por qué, descargas", () => {
    const h = renderToStaticMarkup(<BatchTable rows={[{ id: "b", arsId: "humano", period: "2026-03", cubreArsCents: 540000, included: 4, excluded: [{ number: 7, reason: "falta_autorizacion", motivo: "Falta número de autorización" }], createdAt: "2026-04-01T12:00:00Z" }]} onFile={() => {}} />);
    for (const t of ["2026-03", "humano", "#7: Falta número de autorización", "PDF", "CSV"]) assert.ok(h.includes(t), t);
    assert.ok(renderToStaticMarkup(<BatchTable rows={[]} onFile={() => {}} />).includes("Aún no hay lotes"));
  });
});
