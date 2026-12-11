/** Fase 5A/5B — comprobantes fiscales: estado, alertas visibles, reintento, reemisión, nota de crédito y anulación (propietario). */
import { useEffect, useState } from "react";
import { dateDr, FISCAL_ERR, FISCAL_LABEL, MAIL_LABEL, money, type FactApi, type FiscalAlerts, type FiscalDoc, type FiscalMail } from "./api";
import { errText } from "./errText";

/** Alerts for receipts needing attention. */
export function AlertBar({ a }: { a: FiscalAlerts | null }) {
  if (!a || !a.total) return null;
  const parts = [a.rechazados ? `${a.rechazados} rechazado(s) por corregir` : "", a.reintentando ? `${a.reintentando} con reintentos` : "", a.configuracionPendiente ? `${a.configuracionPendiente} esperando configuración fiscal` : ""].filter(Boolean);
  return <p role="alert" style={{ background: "#fff3cd", color: "#664d03", padding: 8, borderRadius: 4 }}>Comprobantes: {parts.join(" · ")}</p>;
}

/** Receipts table. */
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
            {d.status === "pendiente_envio" && !d.releasedAt && <button className="btn btn-secondary btn-small" type="button" onClick={() => onAct("emit", d)}>Emitir</button>}
            {(d.status === "aceptado" || d.status === "aceptado_condicional") && <><button className="btn btn-secondary btn-small" type="button" onClick={() => onAct("pdf", d)}>PDF</button><button className="btn btn-secondary btn-small" type="button" onClick={() => onAct("xml", d)}>XML</button>{d.recipient === "paciente" && <button className="btn btn-secondary btn-small" type="button" onClick={() => onAct("mail", d)}>Enviar correo</button>}<button className="btn btn-secondary btn-small" type="button" onClick={() => onAct("log", d)}>Envíos</button></>}
            {(d.status === "pendiente_envio" || d.status === "enviado") && d.releasedAt !== null && <button className="btn btn-secondary btn-small" type="button" onClick={() => onAct("retry", d)}>Reintentar</button>}
            {d.status === "rechazado" && <button className="btn btn-secondary btn-small" type="button" onClick={() => onAct("reissue", d)}>Corregir y reemitir</button>}
            {isOwner && d.kind === "factura" && (d.status === "aceptado" || d.status === "aceptado_condicional") && <button className="btn btn-secondary btn-small" type="button" onClick={() => onAct("credit", d)}>Nota de crédito</button>}
            {isOwner && (d.status === "pendiente_envio" || d.status === "rechazado") && <button className="btn btn-secondary btn-small" type="button" onClick={() => onAct("void", d)}>Anular</button>}
          </td>
        </tr>
      ))}</tbody>
    </table>
  );
}

/** Receipt email log. */
export function MailLog({ mails }: { mails: FiscalMail[] }) {
  if (!mails.length) return <p>Sin envíos por correo.</p>;
  return <ul aria-label="Registro de envíos">{mails.map((m) => <li key={m.id}>{dateDr(m.sentAt ?? m.createdAt)} — {MAIL_LABEL[m.status] ?? m.status}{m.lastError ? ` — ${FISCAL_ERR[m.lastError] ?? m.lastError}` : ""}{m.attempts > 1 ? ` (${m.attempts} intentos)` : ""}</li>)}</ul>;
}

/** Select options with "Sin configurar" first. */
const OPT = (o: Record<string, string>) => [["", "Sin configurar"], ...Object.entries(o)].map(([k, v]) => <option key={k} value={k}>{k ? `${k} — ${v}` : v}</option>);
/** e-CF settings. */
export function EcfSettings({ s, onSave }: { s: Record<string, unknown>; onSave: (b: Record<string, unknown>) => void }) {
  const v = (k: string, d = "") => String(s[k] ?? d);
  return (
    <form aria-label="Facturación electrónica" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); const b: Record<string, unknown> = { emitirAutomatico: f.get("auto") === "on" }; for (const k of ["ecfTipoIngresos", "ecfTipoPagoPaciente", "ecfTipoPagoArs", "ecfIndicadorFacturacion", "ecfBienServicio"]) { const x = String(f.get(k) ?? ""); if (x) b[k] = x; } onSave(b); }}>
      <label><input type="checkbox" name="auto" defaultChecked={s.emitirAutomatico !== false} /> Emitir y enviar automáticamente al confirmar</label>
      <label>Tipo de ingresos <select name="ecfTipoIngresos" defaultValue={v("ecfTipoIngresos")}>{OPT({ "01": "Ingresos por operaciones (no financieros)", "02": "Ingresos financieros", "03": "Ingresos extraordinarios", "04": "Ingresos por arrendamientos", "05": "Ingresos por venta de activo depreciable", "06": "Otros ingresos" })}</select></label>
      <label>Tipo de pago paciente <select name="ecfTipoPagoPaciente" defaultValue={v("ecfTipoPagoPaciente", "1")}>{OPT({ "1": "Contado", "2": "Crédito", "3": "Gratuito" })}</select></label>
      <label>Tipo de pago ARS <select name="ecfTipoPagoArs" defaultValue={v("ecfTipoPagoArs", "2")}>{OPT({ "1": "Contado", "2": "Crédito", "3": "Gratuito" })}</select></label>
      <label>Indicador de facturación <select name="ecfIndicadorFacturacion" defaultValue={v("ecfIndicadorFacturacion")}>{OPT({ "4": "Exento" })}</select></label>
      <label>Bien o servicio <select name="ecfBienServicio" defaultValue={v("ecfBienServicio", "2")}>{OPT({ "1": "Bien", "2": "Servicio" })}</select></label>
      <button className="btn btn-primary btn-small" type="submit">Guardar</button>
    </form>
  );
}

/** Comprobantes tab. */
export function Comprobantes({ api, isOwner }: { api: FactApi; isOwner: boolean }) {
  const [estado, setEstado] = useState("");
  const [data, setData] = useState<{ docs: FiscalDoc[]; alertas: FiscalAlerts } | null>(null);
  const [msg, setMsg] = useState("");
  const [log, setLog] = useState<{ id: string; mails: FiscalMail[] } | null>(null);
  const [settings, setSettings] = useState<Record<string, unknown> | null>(null);
  useEffect(() => { if (isOwner) api.entity().then((r) => setSettings(r.entity?.settings ?? {}), () => {}); }, [isOwner]); // eslint-disable-line react-hooks/exhaustive-deps
  const download = async (d: FiscalDoc, ext: "pdf" | "xml") => {
    const { blob } = await api.blob(`/comprobantes/${d.id}/${ext}`);
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${d.encf ?? d.id}.${ext}`; a.click(); URL.revokeObjectURL(a.href);
  };
  const load = () => api.fiscal(estado || undefined).then(setData, (e) => setMsg(errText(e)));
  useEffect(() => { void load(); }, [estado]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (a: string, d: FiscalDoc) => {
    setMsg("");
    try {
      if (a === "retry") await api.fiscalRetry(d.id);
      if (a === "emit") await api.fiscalEmit(d.id);
      if (a === "pdf" || a === "xml") return void (await download(d, a));
      if (a === "mail") { const r = await api.fiscalMail(d.id); setMsg(`Correo: ${MAIL_LABEL[r.mail.status] ?? r.mail.status}`); }
      if (a === "log" || a === "mail") { setLog({ id: d.id, mails: (await api.fiscalDetail(d.id)).mails }); if (a === "log") return; }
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
      {log && <MailLog mails={log.mails} />}
      {data ? <FiscalTable rows={data.docs} isOwner={isOwner} onAct={act} /> : <p>Cargando…</p>}
      {isOwner && settings && <details><summary>Ajustes de facturación electrónica</summary><EcfSettings s={settings} onSave={(b) => api.saveSettings(b).then((r) => { setSettings(r.settings); setMsg("Ajustes guardados"); }, (x) => setMsg(errText(x)))} /></details>}
    </section>
  );
}
