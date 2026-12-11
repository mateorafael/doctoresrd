/** /admin/pagos: suscripciones y pagos (HandyPay vigente en US$; AZUL latente en RD$), pago manual, reembolsos y tasa de cambio AZUL. */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { request, requestBlob } from "../api/client";
import { getAdminToken } from "../auth/adminSession";
import { PAY_STATUS, SUB_STATUS, fecha, rd, type AzulPayment } from "./AzulBilling";
import { money } from "./HandypayBilling";

type HpAdmin = { mode: string; keyMode: string | null; problems: string[]; checkoutReady: boolean; freeMode: boolean; webhookUrl: string; events: string[] };

type Totals = { count: number; subtotalCents: number; itbisCents: number; totalCents: number; itbisRetainedCents: number; itbisNetCents: number };
type AdminState = {
  totals?: { all: Totals; month: Totals & { period: string } };
  enabled: boolean; freeMode: boolean; env: string; missingEnv: string[]; pricing: { rate?: number; rateDate?: string };
  subscriptions: { id: string; ownerType: string; ownerId: string; email: string | null; status: string; interval: string; currentPeriodEnd: string | null; card: { last4: string | null } | null }[];
  payments: (AzulPayment & { ownerType: string | null; ownerId: string | null })[];
};

/** Admin view of Azul payments. */
export function AdminAzul() {
  const token = getAdminToken();
  const [st, setSt] = useState<AdminState | null>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [man, setMan] = useState({ ownerType: "doctor", ownerId: "", interval: "monthly", reference: "", email: "", viaCard: true });
  const [period, setPeriod] = useState(() => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}`; });
  const [rate, setRate] = useState("");
  const [rateDate, setRateDate] = useState("");
  const [hp, setHp] = useState<HpAdmin | null>(null);
  useEffect(() => { request<HpAdmin>("/admin/handypay", {}, token).then(setHp).catch(() => setHp(null)); }, [token]);
  const load = useCallback(() => request<AdminState>("/admin/azul", {}, token).then((s) => { setSt(s); setRate(String(s.pricing.rate ?? "")); setRateDate(s.pricing.rateDate ?? ""); }).catch((e) => setErr(e instanceof Error ? e.message : "Error")), [token]);
  useEffect(() => { void load(); }, [load]);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setErr(""); setMsg("");
    try { await fn(); setMsg(ok); await load(); } catch (e) { setErr(e instanceof Error ? e.message : "Error"); }
  };
  const manual = (e: FormEvent) => { e.preventDefault(); void run(() => request("/admin/azul/manual-payment", { method: "POST", body: JSON.stringify(man) }, token), "Pago manual registrado."); };
  const saveRate = (e: FormEvent) => { e.preventDefault(); void run(() => request("/admin/azul/pricing", { method: "PUT", body: JSON.stringify({ rate: Number(rate), rateDate }) }, token), "Tasa actualizada."); };
  const download607 = () => void run(async () => {
    const { blob, fileName } = await requestBlob(`/admin/azul/607?period=${encodeURIComponent(period)}`, token ?? "");
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = fileName ?? `607-${period}.csv`; a.click(); URL.revokeObjectURL(a.href);
  }, "607 descargado.");
  if (!st) return <div className="card">{err || "Cargando…"}</div>;
  return (
    <div className="stack-form">
      {hp ? (
        <section className="card" data-testid="handypay-admin">
          <h2>Pagos HandyPay</h2>
          <p className="small">Modo: {hp.mode} · Llave: {hp.keyMode ?? "sin llave"} · Checkout: {hp.checkoutReady ? "listo" : "no configurado"} · Modo gratis: {hp.freeMode ? "sí" : "no"}</p>
          {hp.problems.length ? <p className="muted small">Pendiente: {hp.problems.join(", ")}</p> : null}
          <p className="small">Webhook a registrar: <code>{hp.webhookUrl}</code><br />Eventos: {hp.events.join(", ")}</p>
        </section>
      ) : null}
      <section className="card">
        <h2>Pagos AZUL (latente)</h2>
        <p className="small">Cobro con tarjeta: {st.enabled ? "activado" : "desactivado (BILLING_MODE≠azul)"} · Modo gratis: {st.freeMode ? "sí" : "no"} · Ambiente: {st.env}</p>
        {st.missingEnv.length ? <p className="muted small">Faltan variables: {st.missingEnv.join(", ")}</p> : null}
        {msg ? <p className="status status-success">{msg}</p> : null}
        {err ? <p className="status status-error">{err}</p> : null}
      </section>
      {st.totals ? (
        <section className="card" data-testid="azul-totals">
          <h3>Totales e ITBIS</h3>
          <table className="table small"><thead><tr><th></th><th>Cobros</th><th>Subtotal</th><th>ITBIS facturado</th><th>Total cobrado</th><th>ITBIS retenido por AZUL (2%)</th><th>ITBIS neto</th></tr></thead>
            <tbody>{([[`Mes ${st.totals.month.period.slice(4)}/${st.totals.month.period.slice(0, 4)}`, st.totals.month], ["Todo", st.totals.all]] as [string, Totals][]).map(([l, t]) => (
              <tr key={l}><td>{l}</td><td>{t.count}</td><td>{rd(t.subtotalCents)}</td><td>{rd(t.itbisCents)}</td><td>{rd(t.totalCents)}</td><td>{rd(t.itbisRetainedCents)}</td><td>{rd(t.itbisNetCents)}</td></tr>
            ))}</tbody></table>
          <p className="muted small">AZUL retiene como ITBIS el 2% del monto facturado de cada cobro con tarjeta (DGII, Norma General 06-2023). Es un pago adelantado que se acredita en el IT-1 del mes.</p>
          <p><input value={period} onChange={(e) => setPeriod(e.target.value)} pattern="\d{6}" aria-label="Periodo AAAAMM" size={7} /> <button className="btn" onClick={download607}>Descargar 607 (CSV)</button></p>
        </section>
      ) : null}
      <section className="card">
        <h3>Tasa de cambio (RD$ por US$)</h3>
        <form onSubmit={saveRate}><input type="number" step="0.01" min="1" value={rate} onChange={(e) => setRate(e.target.value)} aria-label="Tasa" /> <input type="date" value={rateDate} onChange={(e) => setRateDate(e.target.value)} aria-label="Fecha de la tasa" required /> <button className="btn">Guardar</button></form>
      </section>
      <section className="card">
        <h3>Registrar pago manual (Link de Pagos / transferencia)</h3>
        <form onSubmit={manual} className="stack-form">
          <select value={man.ownerType} onChange={(e) => setMan({ ...man, ownerType: e.target.value })}><option value="doctor">Médico</option><option value="institution">Institución</option></select>
          <input placeholder="ID de la cuenta" value={man.ownerId} onChange={(e) => setMan({ ...man, ownerId: e.target.value })} required />
          <select value={man.interval} onChange={(e) => setMan({ ...man, interval: e.target.value })}><option value="monthly">Mensual</option><option value="annual">Anual</option></select>
          <input placeholder="Referencia del pago" value={man.reference} onChange={(e) => setMan({ ...man, reference: e.target.value })} required />
          <label className="small"><input type="checkbox" checked={man.viaCard} onChange={(e) => setMan({ ...man, viaCard: e.target.checked })} /> Pagado con tarjeta (Link de Pagos AZUL: retiene 2% de ITBIS)</label>
          <input type="email" placeholder="Correo para el recibo (opcional)" value={man.email} onChange={(e) => setMan({ ...man, email: e.target.value })} />
          <button className="btn btn-primary">Marcar como pagado</button>
        </form>
      </section>
      <section className="card">
        <h3>Suscripciones ({st.subscriptions.length})</h3>
        <table className="table small"><thead><tr><th>Cuenta</th><th>Correo</th><th>Estado</th><th>Frecuencia</th><th>Vence</th><th>Tarjeta</th></tr></thead>
          <tbody>{st.subscriptions.map((s) => <tr key={s.id}><td>{s.ownerType === "doctor" ? "Médico" : "Institución"} {s.ownerId}</td><td>{s.email ?? "—"}</td><td>{SUB_STATUS[s.status] ?? s.status}</td><td>{s.interval === "annual" ? "Anual" : "Mensual"}</td><td>{fecha(s.currentPeriodEnd)}</td><td>{s.card?.last4 ? `•••• ${s.card.last4}` : "—"}</td></tr>)}</tbody></table>
      </section>
      <section className="card">
        <h3>Pagos ({st.payments.length})</h3>
        <table className="table small"><thead><tr><th>Fecha</th><th>Cuenta</th><th>Tipo</th><th>Monto</th><th>Ret. ITBIS</th><th>Estado</th><th>Comprobante</th><th></th></tr></thead>
          <tbody>{st.payments.map((p) => <tr key={p.id}><td>{fecha(p.paidAt ?? p.createdAt)}</td><td>{p.ownerId ?? "—"}</td><td>{p.kind}</td><td>{money(p.totalCents, p.currency)}</td><td>{p.currency === "USD" ? "—" : rd(p.itbisRetainedCents ?? 0)}</td><td>{PAY_STATUS[p.status] ?? p.status}</td><td>{p.receiptNumber ?? "—"}</td>
            <td>{p.status === "approved" && p.kind !== "refund" ? <button className="btn btn-small btn-danger" onClick={() => { if (window.confirm(`¿Reembolsar ${money(p.totalCents, p.currency)}?`)) void run(() => request(`/admin/${p.provider === "handypay" ? "handypay" : "azul"}/payments/${encodeURIComponent(p.id)}/refund`, { method: "POST", body: "{}" }, token), "Reembolso procesado."); }}>Reembolsar</button> : null}</td></tr>)}</tbody></table>
      </section>
    </div>
  );
}
