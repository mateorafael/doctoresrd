/**
 * Pagos con tarjeta vía HandyPay (checkout alojado; la tarjeta nunca pasa por DoctoresRD).
 * Precios fijos en US$ con ITBIS incluido. Se muestra solo si la API tiene BILLING_MODE=handypay y FREE_MODE apagado.
 * La activación la confirma el webhook firmado; el regreso desde HandyPay solo muestra "confirmando".
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { request } from "../api/client";
import { PAY_STATUS, SUB_STATUS, fecha, rd, type AzulPayment } from "./AzulBilling";
import { DopRef, DopRefNote, ItbisBreakdown, useBcrdRate } from "./DopReference";
import type { BcrdRateRef } from "../utils/business";

type Line = { line: "plan" | "seats"; quantity: number; unitCents: number; totalCents: number; netCents: number; itbisCents: number };
type Quote = { interval: "monthly" | "annual"; auxiliares: number; lines: Line[]; totalCents: number; netCents: number; itbisCents: number } | null;
type Sub = {
  status: string; interval: string; cancelAtPeriodEnd: boolean; currentPeriodEnd: string | null; lines: { plan: string | null; seats: string | null };
  seatQty: number; graceUntil: string | null;
} | null;
type State = {
  provider: "handypay"; chosenInterval?: "monthly" | "annual" | null; enabled: boolean; freeMode: boolean; available: boolean; annualEnabled: boolean;
  termsVersion: string; subscription: Sub; payments: AzulPayment[]; quotes: { monthly: Quote; annual: Quote };
};

/** Cents to US$. */
const usd = (c: number) => `US$${(c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Monto según la moneda del pago (HandyPay: USD; AZUL: RD$). */
export const money = (c: number, currency?: string) => (currency === "USD" ? usd(c) : rd(c));

const RESULT: Record<string, [string, string]> = {
  procesando: ["info", "Estamos confirmando tu pago con HandyPay. Tu suscripción se activa en cuanto llegue la confirmación (normalmente en segundos)."],
  cancel: ["info", "Cancelaste el pago. No se hizo ningún cargo."],
};

/** HandyPay subscription panel. */
export function HandypayBillingPanel({ base, initialInterval, focus }: { base: string; initialInterval?: "monthly" | "annual"; focus?: boolean }) {
  const [st, setSt] = useState<State | null>(null);
  const rate = useBcrdRate();
  const [interval, setInterval] = useState<"monthly" | "annual">(initialInterval ?? "monthly");
  const [picked, setPicked] = useState(Boolean(initialInterval));
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [result] = useState(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("pago")));
  const load = useCallback(() => request<State>(base).then(setSt).catch(() => setSt(null)), [base]);
  useEffect(() => { void load(); }, [load]);
  // Tras volver de HandyPay, reconsultar unos segundos mientras llega el webhook.
  useEffect(() => {
    if (result !== "procesando") return;
    let n = 0;
    const t = window.setInterval(() => { if (++n > 10) window.clearInterval(t); void load(); }, 3000);
    return () => window.clearInterval(t);
  }, [result, load]);
  useEffect(() => {
    if (!picked && st?.chosenInterval) { setInterval(st.chosenInterval); setPicked(true); }
  }, [st, picked]);
  useEffect(() => {
    if (focus && st?.enabled && !st.freeMode && typeof document !== "undefined") document.querySelector("[data-testid=handypay-billing]")?.scrollIntoView({ block: "start" });
  }, [focus, st]);
  if (!st || !st.enabled || st.freeMode) return null;
  const sub = st.subscription;
  const iv = interval === "annual" && !st.annualEnabled ? "monthly" : interval;
  const q = st.quotes[iv];
  const planLive = sub && ["active", "past_due"].includes(sub.lines.plan ?? sub.lines.seats ?? "");
  const owed = sub && (sub.status === "past_due" || sub.status === "suspended");
  const needsPay = !owed && (!sub || !planLive || sub.status === "pending" || sub.status === "canceled");
  const seatsMissing = !!(planLive && !owed && q && q.auxiliares > 0 && !["active", "past_due"].includes(sub!.lines.seats ?? "") && sub!.lines.plan);
  const act = async (path: string, body?: unknown) => {
    setBusy(true); setErr(""); setNote("");
    try {
      const out = await request<{ url?: string; action?: string; quantity?: number }>(`${base}/${path}`, { method: "POST", body: JSON.stringify(body ?? {}) });
      if (out.url && /^https:\/\//.test(out.url)) { window.location.assign(out.url); return; }
      if (out.action === "updated") setNote(`Auxiliares actualizados: ${out.quantity}. El nuevo monto se cobra en la próxima renovación.`);
      if (out.action === "canceled") setNote("Sin auxiliares activos: esa línea se cancela al final del periodo pagado.");
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo completar la operación.");
    } finally { setBusy(false); }
  };
  const res = result ? RESULT[result] : null;
  const per = iv === "annual" ? "al año" : "al mes";
  const terms = (
    <label className="small">
      <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} data-testid="handypay-accept" />{" "}
      Acepto los <Link to="/terminos-pagos" target="_blank">Términos y políticas de pago</Link> (<Link to="/reembolsos" target="_blank">reembolsos</Link>, <Link to="/seguridad-pagos" target="_blank">seguridad</Link>).
    </label>
  );
  return (
    <section className="card" data-testid="handypay-billing">
      <h2>{focus ? "Completa tu suscripción" : "Pago con tarjeta"}</h2>
      {res ? <p className={`status status-${res[0]}`} role="status">{res[1]}</p> : null}
      {sub ? (
        <div>
          <p><strong>Suscripción:</strong> {SUB_STATUS[sub.status] ?? sub.status} · {sub.interval === "annual" ? "anual" : "mensual"}
            {sub.currentPeriodEnd ? ` · ${sub.cancelAtPeriodEnd ? "acceso hasta" : "próxima renovación"} ${fecha(sub.currentPeriodEnd)}` : ""}
            {sub.seatQty ? ` · ${sub.seatQty} auxiliar(es)` : ""}</p>
          {sub.status === "past_due" ? <p className="status status-error">No pudimos cobrar tu tarjeta. HandyPay lo reintentará; actualiza tu tarjeta para evitar la suspensión{sub.graceUntil ? ` (a partir del ${fecha(sub.graceUntil)})` : ""}.</p> : null}
          {sub.status === "suspended" ? <p className="status status-error">Tu cuenta está suspendida por falta de pago: puedes ver y exportar tus datos, pero no crear ni editar. Actualiza tu tarjeta para reactivarla.</p> : null}
          <div className="row-actions">
            {planLive || owed ? <button className="btn" disabled={busy} onClick={() => act("portal")} data-testid="handypay-portal">{owed ? "Actualizar tarjeta" : "Gestionar pago"}</button> : null}{" "}
            {sub.status === "active" && !sub.cancelAtPeriodEnd ? <button className="btn btn-danger" disabled={busy} onClick={() => act("cancel")}>Cancelar renovación</button> : null}
            {sub.status === "active" && sub.cancelAtPeriodEnd ? <button className="btn" disabled={busy} onClick={() => act("resume")}>Reanudar renovación</button> : null}{" "}
            {sub.lines.seats && ["active", "past_due"].includes(sub.lines.seats) ? <button className="btn" disabled={busy} onClick={() => act("seats")}>Actualizar auxiliares</button> : null}
          </div>
        </div>
      ) : null}
      {needsPay || seatsMissing ? (
        st.available && q ? (
          <div className="stack-form">
            {needsPay && st.annualEnabled ? (
              <fieldset>
                <legend>Frecuencia</legend>
                <label><input type="radio" checked={iv === "monthly"} onChange={() => { setInterval("monthly"); setPicked(true); }} /> Mensual</label>{" "}
                <label><input type="radio" checked={iv === "annual"} onChange={() => { setInterval("annual"); setPicked(true); }} /> Anual</label>
              </fieldset>
            ) : null}
            <HandypayQuoteSummary lines={q.lines.filter((l) => (seatsMissing ? l.line === "seats" : true))} per={per} rate={rate} twoSteps={needsPay && q.lines.length > 1} />
            {q.totalCents > 0 ? (
              <>
                {terms}
                <button className="btn btn-primary" disabled={busy || !accept} onClick={() => act("checkout", { interval: iv, acceptTerms: true, termsVersion: st.termsVersion })} data-testid="handypay-pay">
                  {seatsMissing ? "Pagar cuentas de auxiliar" : "Pagar con tarjeta"}
                </button>
                <p className="muted small">Serás dirigido a la página segura de HandyPay. No guardamos los datos de tu tarjeta. Montos en US$ con ITBIS incluido.</p>
              </>
            ) : <p className="muted small">Sin auxiliares activos no hay nada que cobrar.</p>}
          </div>
        ) : <p className="muted small">Los pagos con tarjeta aún no están disponibles. Escríbenos a contacto@doctoresrd.com.</p>
      ) : null}
      {note ? <p className="status status-success" role="status">{note}</p> : null}
      {err ? <p className="status status-error" role="alert">{err}</p> : null}
      {st.payments.length ? (
        <table className="table small">
          <thead><tr><th>Fecha</th><th>Monto</th><th>Estado</th><th>Recibo interno (no fiscal)</th></tr></thead>
          <tbody>{st.payments.map((p) => (
            <tr key={p.id}><td>{fecha(p.paidAt ?? p.createdAt)}</td><td>{money(p.totalCents, p.currency)}</td><td>{PAY_STATUS[p.status] ?? p.status}</td><td>{p.receiptNumber ?? "—"}</td></tr>
          ))}</tbody>
        </table>
      ) : null}
    </section>
  );
}

/**
 * Resumen previo al pago: por línea, sin ITBIS + ITBIS (18%) en línea aparte = total (US$), cada monto con su
 * equivalente de referencia en RD$ (si hay tasa BCRD fijada).
 */
export function HandypayQuoteSummary({ lines, per, rate, twoSteps }: { lines: Line[]; per: string; rate: BcrdRateRef | null; twoSteps?: boolean }) {
  return (
    <div className="small" data-testid="handypay-quote">
      {lines.map((l) => (
        <p key={l.line} data-testid={`handypay-quote-${l.line}`}>
          {l.line === "plan" ? "Plan médico" : `Cuentas de auxiliar × ${l.quantity}`}: <strong>{usd(l.totalCents)}</strong><DopRef cents={l.totalCents} rate={rate} /> {per}
          <br />
          <ItbisBreakdown totalCents={l.totalCents} split={{ netCents: l.netCents, itbisCents: l.itbisCents }} rate={rate} testId={`handypay-itbis-${l.line}`} />
        </p>
      ))}
      {twoSteps ? <p className="muted">Se pagan en dos pasos: primero el plan y luego las cuentas de auxiliar.</p> : null}
      <DopRefNote rate={rate} />
    </div>
  );
}
