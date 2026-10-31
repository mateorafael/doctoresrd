import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { EcfSettings, FiscalTable, MailLog } from "./Comprobantes";
import type { FiscalDoc } from "./api";

const d = (o: Partial<FiscalDoc>): FiscalDoc => ({ id: "x", encounterId: "e", kind: "factura", recipient: "paciente", ecfType: "32", amountCents: 30000, status: "aceptado", encf: "E320000000001", issuedAt: "2026-03-10T16:00:00Z", rejectReason: null, attempts: 1, lastError: null, replacesId: null, referencesId: null, createdAt: "2026-03-10T16:00:00Z", releasedAt: "2026-03-10T16:00:00Z", ...o });
describe("Facturación F5B (web)", () => {
  it("Emitir solo si no liberado; PDF/XML/correo solo aceptado", () => {
    const h = renderToStaticMarkup(<FiscalTable rows={[d({ id: "p", status: "pendiente_envio", encf: null, releasedAt: null })]} isOwner onAct={() => {}} />);
    assert.ok(h.includes("Emitir") && !h.includes("PDF") && !h.includes("Reintentar"));
    const a = renderToStaticMarkup(<FiscalTable rows={[d({})]} isOwner={false} onAct={() => {}} />);
    for (const t of ["PDF", "XML", "Enviar correo", "Envíos"]) assert.ok(a.includes(t), t);
    assert.ok(!renderToStaticMarkup(<FiscalTable rows={[d({ recipient: "ars" })]} isOwner onAct={() => {}} />).includes("Enviar correo"));
  });
  it("registro de envíos y ajustes", () => {
    const l = renderToStaticMarkup(<MailLog mails={[{ id: "m", status: "sin_correo", attempts: 1, lastError: null, sentAt: null, createdAt: "2026-03-10T16:00:00Z" }, { id: "n", status: "pendiente", attempts: 2, lastError: "ENVIO_FALLIDO", sentAt: null, createdAt: "2026-03-10T16:00:00Z" }]} />);
    for (const t of ["Paciente sin correo (descargable)", "Falló el envío; se reintenta", "2 intentos"]) assert.ok(l.includes(t), t);
    const s = renderToStaticMarkup(<EcfSettings s={{ emitirAutomatico: false }} onSave={() => {}} />);
    assert.ok(s.includes("Emitir y enviar automáticamente al confirmar") && !s.includes("checked"));
    assert.ok(s.includes("Sin configurar") && s.includes("4 — Exento"));
  });
});
