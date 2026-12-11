/**
 * Comprobantes fiscales (e-CF) que DoctoresRD emite por los pagos de la suscripción del médico.
 * Los del ambiente de pruebas de la DGII se muestran como copias de prueba, sin validez fiscal.
 */
import { useCallback, useEffect, useState } from "react";
import { request, requestBlob } from "../api/client";
import { fecha, rd } from "./AzulBilling";

type Receipt = {
  id: string; encf: string; ecfType: string; issuedAt: string; environment: string; testCopy: boolean; description: string;
  totalCents: number; origTotalCents: number; origCurrency: string; status: string; hasPdf: boolean; hasXml: boolean;
};
const TIPO: Record<string, string> = { "31": "Crédito fiscal (E31)", "32": "Consumo (E32)" };
const ESTADO: Record<string, string> = {
  en_cola: "En proceso", firmado: "En proceso", enviado: "En validación en la DGII", aceptado: "Aceptado", aceptado_condicional: "Aceptado condicional", rechazado: "Rechazado",
};
/** Cents to US$. */
const usd = (c: number) => `US$${(c / 100).toFixed(2)}`;

/** Receipts DoctoresRD issued to the subscriber. */
export function FiscalReceipts({ token, showTaxIdForm }: { token: string | null; showTaxIdForm: boolean }) {
  const [rows, setRows] = useState<Receipt[] | null>(null);
  const [taxId, setTaxId] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => {
    request<{ receipts: Receipt[]; buyerTaxId: string | null }>("/doctors/me/ecf", {}, token)
      .then((r) => { setRows(r.receipts); setSaved(r.buyerTaxId); setTaxId(r.buyerTaxId ?? ""); })
      .catch(() => setRows(null));
  }, [token]);
  useEffect(() => { load(); }, [load]);
  if (!rows || (!rows.length && !showTaxIdForm)) return null;

  const download = async (r: Receipt, kind: "pdf" | "xml") => {
    setMsg(null);
    try {
      const { blob, fileName } = await requestBlob(`/doctors/me/ecf/${r.id}/${kind}`, token ?? "");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = fileName ?? `${r.encf}.${kind}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch {
      setMsg("No pudimos descargar el archivo. Intenta de nuevo en unos minutos.");
    }
  };
  const saveTaxId = async () => {
    setMsg(null);
    try {
      const r = await request<{ buyerTaxId: string | null }>("/doctors/me/ecf/tax-id", { method: "PUT", body: JSON.stringify({ taxId }) }, token);
      setSaved(r.buyerTaxId);
      setMsg(r.buyerTaxId ? "Listo. Tus próximos comprobantes saldrán a nombre de ese RNC o cédula (crédito fiscal)." : "Listo. Tus próximos comprobantes serán de consumo.");
    } catch (e) {
      setMsg((e as Error).message || "No pudimos guardar el RNC.");
    }
  };
  const anyTest = rows.some((r) => r.testCopy);
  return (
    <div className="fiscal-receipts" data-testid="fiscal-receipts">
      <h3>Comprobantes fiscales</h3>
      {anyTest ? (
        <p className="muted small">
          <strong>Copias de prueba, sin validez fiscal.</strong> DoctoresRD todavía está en el proceso de certificación con la DGII: estos
          comprobantes se emiten en su ambiente de pruebas y no sirven para crédito fiscal ni para gastos deducibles.
        </p>
      ) : null}
      {rows.length ? (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Fecha</th><th>Comprobante</th><th>Total</th><th>Estado en la DGII</th><th>Archivos</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{fecha(r.issuedAt)}</td>
                  <td>
                    {r.encf}
                    <div className="muted small">{TIPO[r.ecfType] ?? r.ecfType}{r.testCopy ? " · copia de prueba" : ""}</div>
                  </td>
                  <td>
                    {rd(r.totalCents)}
                    <div className="muted small">Cobrado: {usd(r.origTotalCents)}</div>
                  </td>
                  <td>{ESTADO[r.status] ?? r.status}</td>
                  <td>
                    <button type="button" className="btn btn-secondary btn-small" disabled={!r.hasPdf} onClick={() => void download(r, "pdf")}>PDF</button>{" "}
                    <button type="button" className="btn btn-secondary btn-small" disabled={!r.hasXml} onClick={() => void download(r, "xml")}>XML</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {showTaxIdForm || rows.length ? (
        <div className="fiscal-taxid">
          <label className="small">
            RNC o cédula para tus comprobantes (opcional)
            <input value={taxId} inputMode="numeric" maxLength={13} placeholder="Ej.: 131234567" onChange={(e) => setTaxId(e.target.value)} />
          </label>
          <button type="button" className="btn btn-secondary btn-small" disabled={(taxId.replace(/\D/g, "") || null) === saved} onClick={() => void saveTaxId()}>Guardar</button>
          <p className="muted small">Con RNC o cédula recibes una factura de crédito fiscal (E31); sin él, una factura de consumo (E32).</p>
        </div>
      ) : null}
      {msg ? <p className="small">{msg}</p> : null}
    </div>
  );
}
