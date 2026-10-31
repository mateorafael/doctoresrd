/** Fase 5A — comprobantes fiscales: estado, alertas visibles, reintento, reemisión, nota de crédito y anulación (propietario). */
import { useEffect, useState } from "react";
import { dateDr, FISCAL_ERR, FISCAL_LABEL, money, type FactApi, type FiscalAlerts, type FiscalDoc } from "./api";
import { errText } from "./errText";

export function AlertBar({ a }: { a: FiscalAlerts | null }) {
  if (!a || !a.total) return null;
  const parts = [a.rechazados ? `${a.rechazados} rechazado(s) por corregir` : "", a.reintentando ? `${a.reintentando} con reintentos` : "", a.configuracionPendiente ? `${a.configuracionPendiente} esperando configuración fiscal` : ""].filter(Boolean);
  return <p role="alert" style={{ background: "#fff3cd", color: "#664d03", padding: 8, borderRadius: 4 }}>Comprobantes: {parts.join(" · ")}</p>;
}

export function FiscalTable({ rows, isOwner, onAct }: { rows: FiscalDoc[]; isOwner: boolean; onAct: (a: string, d: FiscalDoc) => void }) {
  if (!rows.length) return <p>No hay comprobantes.</p>;
  return (
    <table className="fact-table">
      <thead><tr><th>Fecha</th><th>Tipo</th><th>Para</th><th>e-NCF</th><th>Monto</th><th>Estado</th><th /></tr></thead>
      <tbody>{rows.map((d) => (
        <tr key={d.id}>
          <td>{dateDr(d.issuedAt ?? d.createdAt)}</td>
          <td>{d.kind === "nota_credito" ? "Nota de crédito" : "Factura"}{d.ecfType ? ` (${d.ecfType})` : ""}</td>
          <td>{d.recipient === "ars" ? "ARS" : "Paciente"}</td>
          <td>{d.encf ?? "—"}</td>
          <td>{money(d.amountCents)}</td>
          <td>{FISCAL_LABEL[d.status] ?? d.status}{d.rejectReason ? ` — ${d.rejectReason}` : ""}{d.lastError ? ` — ${FISCAL_ERR[d.lastError.replace(/_AGOTADO$/, "")] ?? d.lastError}` : ""}{d.attempts > 1 ? ` (${d.attempts} intentos)` : ""}</td>
          <td>
            {(d.status === "pendiente_envio" || d.status === "enviado") && <button type="button" onClick={() => onAct("retry", d)}>Reintentar</button>}
            {d.status === "rechazado" && <button type="button" onClick={() => onAct("reissue", d)}>Corregir y reemitir</button>}
            {isOwner && d.kind === "factura" && (d.status === "aceptado" || d.status === "aceptado_condicional") && <button type="button" onClick={() => onAct("credit", d)}>Nota de crédito</button>}
            {isOwner && (d.status === "pendiente_envio" || d.status === "rechazado") && <button type="button" onClick={() => onAct("void", d)}>Anular</button>}
          </td>
        </tr>
      ))}</tbody>
    </table>
  );
}

export function Comprobantes({ api, isOwner }: { api: FactApi; isOwner: boolean }) {
  const [estado, setEstado] = useState("");
  const [data, setData] = useState<{ docs: FiscalDoc[]; alertas: FiscalAlerts } | null>(null);
  const [msg, setMsg] = useState("");
  const load = () => api.fiscal(estado || undefined).then(setData, (e) => setMsg(errText(e)));
  useEffect(() => { void load(); }, [estado]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (a: string, d: FiscalDoc) => {
    setMsg("");
    try {
      if (a === "retry") await api.fiscalRetry(d.id);
      if (a === "reissue") {
        const t = window.prompt("RNC o cédula del comprador (vacío = sin cambio)");
        if (t === null) return;
        await api.fiscalReissue(d.id, t.trim() ? { buyerTaxId: t.trim() } : {});
      }
      if (a === "credit") {
        const amount = window.prompt("Monto de la nota de crédito (RD$)"); if (!amount) return;
        const reason = window.prompt("Motivo"); if (!reason) return;
        await api.fiscalCredit(d.id, { amount, reason });
      }
      if (a === "void" && window.confirm("¿Anular este comprobante?")) await api.fiscalVoid(d.id);
      await load();
    } catch (e) { setMsg(errText(e)); }
  };
  return (
    <section>
      <AlertBar a={data?.alertas ?? null} />
      <label>Estado <select value={estado} onChange={(e) => setEstado(e.target.value)}><option value="">Todos</option>{Object.entries(FISCAL_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      {msg && <p role="alert">{msg}</p>}
      {data ? <FiscalTable rows={data.docs} isOwner={isOwner} onAct={act} /> : <p>Cargando…</p>}
    </section>
  );
}
