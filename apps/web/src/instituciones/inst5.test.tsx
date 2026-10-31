import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { InstAgendaView, InstBillingView, InstPanelView } from "./InstOperacion";
import { DoctorClaimAuthView } from "./DoctorInstOps";

const bk = { id: "b1", doctorId: "d1", doctorName: "Dra. Ruiz", start: "2026-11-02T13:00:00Z", end: "2026-11-02T13:30:00Z", status: "confirmed", patientName: "Juan", phone: "809", canManage: false };
const enc = { id: "e1", number: 7, doctorId: "d1", serviceDate: "2026-11-01T12:00:00Z", status: "confirmado", arsId: "humano", type: "consulta", totals: { tarifaCents: 200000, cubreArsCents: 160000, pacientePagaCents: 40000 }, glosas: [{ amountCents: 5000, status: "abierta" }], canClaim: false };

describe("Instituciones F5 (web)", () => {
  it("agenda: cancelar solo si el médico lo permite", () => {
    assert.doesNotMatch(renderToStaticMarkup(<InstAgendaView rows={[bk]} onCancel={() => undefined} />), /Cancelar/);
    const h = renderToStaticMarkup(<InstAgendaView rows={[{ ...bk, canManage: true }]} onCancel={() => undefined} />);
    assert.match(h, /Cancelar/); assert.match(h, /Dra\. Ruiz/); assert.match(h, /Confirmada/);
  });
  it("panel solo con conteos", () => {
    const h = renderToStaticMarkup(<InstPanelView p={{ medicosActivos: 3, afiliacionesPendientes: 1, usuariosActivos: 2, medicosConAgendaCompartida: 1, citasProximos7Dias: 9 }} />);
    assert.match(h, /Médicos activos/); assert.match(h, /9/);
  });
  it("facturación: montos y glosas; reclamación solo con autorización del médico", () => {
    const h = renderToStaticMarkup(<InstBillingView rows={[enc]} onClaim={() => undefined} />);
    assert.match(h, /1,600\.00|1\.600,00/); assert.doesNotMatch(h, /Reclamación ARS/); assert.doesNotMatch(h, /CIE-10|Diagn/i);
    assert.match(renderToStaticMarkup(<InstBillingView rows={[{ ...enc, canClaim: true }]} onClaim={() => undefined} />), /Reclamación ARS/);
  });
  it("médico: texto verbatim, solo personal elegible seleccionable, revocar individual o total", () => {
    const d = { authorization: { version: "1.0", text: "AUTORIZACIÓN DEL MÉDICO texto", textHash: "h" }, staff: [
      { id: "u1", name: "Eva", role: "staff", billing: true, confidentialityAccepted: true, selectable: true },
      { id: "u2", name: "Pedro", role: "staff", billing: true, confidentialityAccepted: false, selectable: false },
      { id: "u3", name: "Lía", role: "staff", billing: true, confidentialityAccepted: true, selectable: true }], grants: [{ id: "g1", instUserId: "u3", grantedAt: "2026-10-01" }] };
    const h = renderToStaticMarkup(<DoctorClaimAuthView d={d} />);
    assert.match(h, /AUTORIZACIÓN DEL MÉDICO texto/); assert.match(h, /versión 1\.0/);
    assert.match(h, /<option value="u1">Eva/); assert.doesNotMatch(h, /Pedro/); assert.doesNotMatch(h, /<option value="u3">/);
    assert.match(h, /Lía.*Revocar/); assert.match(h, /Revocar a toda la institución/);
  });
});
