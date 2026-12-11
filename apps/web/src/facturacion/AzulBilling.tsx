/** Pagos con tarjeta vía AZUL (Payment Page). Se muestra solo si la API tiene BILLING_MODE=azul y FREE_MODE apagado. */
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { request } from "../api/client";

type Quote = { interval: "monthly" | "annual"; auxiliares: number; planUsd: number; auxUsd: number; subtotalUsd: number; subtotalCents: number; itbisCents: number; totalCents: number; rate: number; rateDate: string };
type Sub = { status: string; interval: string; cancelAtPeriodEnd: boolean; currentPeriodEnd: string | null; card: { last4: string | null; brand: string | null; expiry: string | null } | null; failedAttempts: number; nextRetryAt: string | null } | null;
/** Azul payment. */
export type AzulPayment = { id: string; kind: string; status: string; orderNumber: string; interval: string; auxCount: number; totalCents: number; itbisCents: number; paidAt: string | null; receiptNumber: string | null; invoiceKind: string | null; reference: string | null; responseMessage: string | null; createdAt: string; periodStart: string; periodEnd: string; itbisRetainedCents?: number; hasBuyerTaxId?: boolean; currency?: string; provider?: string };
type State = { chosenInterval?: "monthly" | "annual" | null; enabled: boolean; freeMode: boolean; available: boolean; termsVersion: string; subscription: Sub; payments: AzulPayment[]; quotes: { monthly: Quote; annual: Quote } };

/** Cents to RD$. */
export const rd = (c: number) => `RD$${(c / 100).toLocaleString("es-DO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Date in Spanish, Dominican time. */
export const fecha = (s: string | null) => (s ? new Date(s).toLocaleDateString("es-DO", { timeZone: "America/Santo_Domingo" }) : "—");
/** Subscription status labels. */
export const SUB_STATUS: Record<string, string> = { pending: "Pendiente de primer pago", active: "Activa", past_due: "Pago atrasado", suspended: "Suspendida", canceled: "Cancelada" };
/** Payment status labels. */
export const PAY_STATUS: Record<string, string> = { pending: "En proceso", approved: "Aprobado", declined: "Rechazado", error: "Error", refunded: "Reembolsado", canceled: "Cancelado" };
const RESULT: Record<string, [string, string]> = {
  approved: ["success", "¡Pago aprobado! Tu suscripción está activa."],
  declined: ["error", "El pago fue rechazado por el banco. Puedes intentar con otra tarjeta."],
  cancel: ["info", "Cancelaste el pago. No se hizo ningún cargo."],
  invalid: ["error", "No pudimos validar la respuesta del pago. Si se te cobró, escríbenos a contacto@doctoresrd.com."],
};

/** Envía el formulario firmado al Payment Page de AZUL (los datos de tarjeta nunca pasan por nuestros servidores). */
function submitToAzul(action: string, fields: Record<string, string>) {
  const f = document.createElement("form");
  f.method = "POST";
  f.action = action;
  for (const [k, v] of Object.entries(fields)) {
    const i = document.createElement("input");
    i.type = "hidden";
    i.name = k;
    i.value = v;
    f.appendChild(i);
  }
  document.body.appendChild(f);
  f.submit();
}

/** Azul billing panel. */
export function AzulBillingPanel({ base, initialInterval, focus }: { base: string; initialInterval?: "monthly" | "annual"; focus?: boolean }) {
  const [st, setSt] = useState<State | null>(null);
  const [interval, setInterval] = useState<"monthly" | "annual">(initialInterval ?? "monthly");
  const [picked, setPicked] = useState(Boolean(initialInterval));
  const [accept, setAccept] = useState(false);
  const [taxId, setTaxId] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [result] = useState(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("pago")));
  const load = useCallback(() => request<State>(base).then(setSt).catch(() => setSt(null)), [base]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!picked && st?.chosenInterval) { setInterval(st.chosenInterval); setPicked(true); }
  }, [st, picked]);
  useEffect(() => {
    if (focus && st?.enabled && !st.freeMode && typeof document !== "undefined") document.querySelector("[data-testid=azul-billing]")?.scrollIntoView({ block: "start" });
  }, [focus, st]);
  if (!st || !st.enabled || st.freeMode) return null;
  const sub = st.subscription;
  const q = st.quotes[interval];
  const needsPay = !sub || sub.status === "pending" || sub.status === "canceled" || sub.status === "past_due" || sub.status === "suspended";
  const act = async (path: string, body?: unknown) => {
    setBusy(true); setErr("");
    try {
      const out = await request<{ action?: string; fields?: Record<string, string> }>(`${base}/${path}`, { method: "POST", body: JSON.stringify(body ?? {}) });
      if (out.action && out.fields) return submitToAzul(out.action, out.fields);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo completar la operación.");
    } finally { setBusy(false); }
  };
  const res = result ? RESULT[result] : null;
  return (
    <section className="card" data-testid="azul-billing">
      <h2>{focus ? "Completa tu suscripción" : "Pago con tarjeta"}</h2>
      {res ? <p className={`status status-${res[0]}`} role="status">{res[1]}</p> : null}
      {sub ? (
        <div>
          <p><strong>Suscripción:</strong> {SUB_STATUS[sub.status] ?? sub.status} · {sub.interval === "annual" ? "anual" : "mensual"}
            {sub.currentPeriodEnd ? ` · ${sub.cancelAtPeriodEnd ? "acceso hasta" : "próximo cobro"} ${fecha(sub.currentPeriodEnd)}` : ""}</p>
          {sub.card ? <p className="muted small">Tarjeta {sub.card.brand ?? ""} terminada en {sub.card.last4 ?? "••••"}</p> : null}
          {sub.status === "past_due" ? <p className="status status-error">No pudimos cobrar tu tarjeta. Reintentaremos{sub.nextRetryAt ? ` el ${fecha(sub.nextRetryAt)}` : ""}. Puedes pagar ahora con otra tarjeta.</p> : null}
          {sub.status === "suspended" ? <p className="status status-error">Tu cuenta está suspendida por falta de pago: puedes ver y exportar tus datos, pero no crear ni editar. Paga para reactivarla.</p> : null}
          {sub.status === "active" && !sub.cancelAtPeriodEnd ? <button className="btn btn-danger" disabled={busy} onClick={() => act("cancel")}>Cancelar renovación</button> : null}
          {sub.status === "active" && sub.cancelAtPeriodEnd ? <button className="btn" disabled={busy} onClick={() => act("resume")}>Reanudar renovación</button> : null}
        </div>
      ) : null}
      {needsPay ? (
        st.available ? (
          <div className="stack-form">
            {!sub || sub.status === "pending" || sub.status === "canceled" ? (
              <fieldset>
                <legend>Frecuencia</legend>
                <label><input type="radio" checked={interval === "monthly"} onChange={() => { setInterval("monthly"); setPicked(true); }} /> Mensual</label>{" "}
                <label><input type="radio" checked={interval === "annual"} onChange={() => { setInterval("annual"); setPicked(true); }} /> Anual</label>
              </fieldset>
            ) : null}
            <p className="small">
              {q.planUsd > 0 ? <>Plan: US${q.planUsd}{" · "}</> : null}
              Auxiliares activos ({q.auxiliares}): US${q.auxUsd}{" · "}{q.interval === "annual" ? "por año" : "por mes"}<br />
              Tasa de cambio: RD${q.rate} por US$1, vigente desde el {fecha(q.rateDate + "T12:00:00")} (referencia BCRD)<br />
              Subtotal {rd(q.subtotalCents)} + ITBIS {rd(q.itbisCents)} = <strong data-testid="azul-total">{rd(q.totalCents)}</strong> (monto exacto a cobrar)
            </p>
            {q.totalCents > 0 ? (
              <>
                <label className="small">
                  RNC o cédula para factura de crédito fiscal (opcional; sin él se emite factura de consumo){" "}
                  <input inputMode="numeric" maxLength={13} value={taxId} onChange={(e) => setTaxId(e.target.value)} data-testid="azul-rnc" aria-label="RNC o cédula" />
                </label>
                <label className="small">
                  <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} data-testid="azul-accept" />{" "}
                  Acepto los <Link to="/terminos-pagos" target="_blank">Términos y políticas de pago</Link> (<Link to="/reembolsos" target="_blank">reembolsos</Link>, <Link to="/seguridad-pagos" target="_blank">seguridad</Link>).
                </label>
                <button className="btn btn-primary" disabled={busy || !accept} onClick={() => act("checkout", { interval, acceptTerms: true, termsVersion: st.termsVersion, ...(taxId.replace(/\D/g, "") ? { buyerTaxId: taxId.replace(/\D/g, "") } : {}) })}>
                  {sub?.status === "past_due" || sub?.status === "suspended" ? "Pagar ahora" : "Pagar con tarjeta"}
                </button>
                <p className="muted small">Serás dirigido a la página segura de AZUL. No guardamos los datos de tu tarjeta.</p>
              </>
            ) : <p className="muted small">Sin auxiliares activos no hay nada que cobrar.</p>}
          </div>
        ) : <p className="muted small">Los pagos con tarjeta aún no están disponibles. Escríbenos a contacto@doctoresrd.com para pagar por otro medio.</p>
      ) : null}
      {err ? <p className="status status-error" role="alert">{err}</p> : null}
      {st.payments.length ? (
        <table className="table small">
          <thead><tr><th>Fecha</th><th>Monto</th><th>Estado</th><th>Recibo interno (no fiscal)</th></tr></thead>
          <tbody>{st.payments.map((p) => (
            <tr key={p.id}><td>{fecha(p.paidAt ?? p.createdAt)}</td><td>{rd(p.totalCents)}</td><td>{PAY_STATUS[p.status] ?? p.status}</td><td>{p.receiptNumber ?? "—"}</td></tr>
          ))}</tbody>
        </table>
      ) : null}
    </section>
  );
}
