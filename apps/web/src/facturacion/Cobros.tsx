/** Fase 4 — cobros: pagos del paciente y de la ARS, envío manual asistido, glosas con historial y CxC. */
import { useCallback, useEffect, useState } from "react";
import { COLOR_LABEL, dateDr, GLOSA_LABEL, METHOD_LABEL, money, type Cobro, type Cobros, type CxcRow, type FactApi } from "./api";
import { errText } from "./errText";

const BG = { verde: "#1e7e34", ambar: "#b26a00", rojo: "#b00020", gris: "#6c757d" } as const;
/** Payment status badge. */
export function CobroBadge({ c }: { c: Cobro | null | undefined }) {
  const color = c?.color ?? "gris";
  return <span className={`fact-badge fact-badge-${color}`} style={{ background: BG[color], color: "#fff", borderRadius: 4, padding: "1px 6px", fontSize: "0.85em" }}>{COLOR_LABEL[color]}</span>;
}
/** Today in Dominican time. */
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Santo_Domingo" });

/** Charges, payments and glosas of an encounter. */
export function CobrosView({ d, canPay, onPay, onSend, onGlosa }: {
  d: Cobros; canPay: boolean;
  onPay: (b: Record<string, unknown>) => void; onSend: (b: Record<string, unknown>) => void; onGlosa: (id: string, status: string, note: string) => void;
}) {
  const [f, setF] = useState({ payer: "paciente", method: "efectivo", amount: "", paidAt: today(), reference: "", batch: "", glosaReason: "" });
  const [s, setS] = useState({ sentAt: today(), channel: "portal", reference: "" });
  const [note, setNote] = useState("");
  const l = d.ledger;
  if (!l) return null;
  const set = (k: string, v: string) => setF((o) => ({ ...o, [k]: v, ...(k === "payer" ? { method: v === "ars" ? "transferencia" : "efectivo" } : {}) }));
  return (
    <section className="fact-cobros">
      <h4>Cobro <CobroBadge c={l} /></h4>
      <p>Pendiente ARS: <strong>{money(l.arsPendienteCents)}</strong> · Pendiente paciente: <strong>{money(l.pacientePendienteCents)}</strong>{l.glosaAbiertaCents ? <> · Glosa abierta: <strong>{money(l.glosaAbiertaCents)}</strong></> : null}</p>
      <p>Envío a la ARS: {d.sent.at ? `${dateDr(d.sent.at)} · ${d.sent.channel}${d.sent.reference ? ` · ${d.sent.reference}` : ""}` : "no enviado"}</p>
      {canPay && l.charges.cubre > 0 ? (
        <p>
          <input type="date" aria-label="Fecha de envío" value={s.sentAt} onChange={(e) => setS({ ...s, sentAt: e.target.value })} />{" "}
          <select aria-label="Medio de envío" value={s.channel} onChange={(e) => setS({ ...s, channel: e.target.value })}>{["portal", "correo", "fisico", "otro"].map((c) => <option key={c} value={c}>{c === "fisico" ? "Físico" : c[0].toUpperCase() + c.slice(1)}</option>)}</select>{" "}
          <input aria-label="Referencia de envío" placeholder="Referencia" value={s.reference} onChange={(e) => setS({ ...s, reference: e.target.value })} maxLength={80} />{" "}
          <button className="btn btn-secondary btn-small" type="button" onClick={() => onSend(s)}>Marcar como enviado</button>
        </p>
      ) : null}
      <table className="fact-table">
        <thead><tr><th>Fecha</th><th>Quién</th><th>Medio</th><th>Monto</th><th>Referencia / lote</th></tr></thead>
        <tbody>{d.payments.length ? d.payments.map((p) => <tr key={p.id}><td>{dateDr(p.paidAt)}</td><td>{p.payer === "ars" ? "ARS" : "Paciente"}</td><td>{METHOD_LABEL[p.method] ?? p.method}</td><td>{money(p.amountCents)}</td><td>{[p.reference, p.batch && `lote ${p.batch}`].filter(Boolean).join(" · ")}</td></tr>) : <tr><td colSpan={5}>Sin pagos registrados.</td></tr>}</tbody>
      </table>
      {canPay && (l.arsPendienteCents > 0 || l.pacientePendienteCents > 0) ? (
        <form className="fact-pay" onSubmit={(e) => { e.preventDefault(); onPay(f); }}>
          <select aria-label="Quién paga" value={f.payer} onChange={(e) => set("payer", e.target.value)}><option value="paciente">Paciente</option>{l.charges.cubre > 0 ? <option value="ars">ARS</option> : null}</select>{" "}
          <select aria-label="Medio" value={f.method} onChange={(e) => set("method", e.target.value)}>{(f.payer === "ars" ? ["transferencia", "cheque", "otro"] : ["efectivo", "tarjeta", "transferencia"]).map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}</select>{" "}
          <input aria-label="Monto" placeholder="Monto RD$" value={f.amount} onChange={(e) => set("amount", e.target.value)} required />{" "}
          <input type="date" aria-label="Fecha de pago" value={f.paidAt} onChange={(e) => set("paidAt", e.target.value)} required />{" "}
          <input aria-label="Referencia" placeholder="Referencia" value={f.reference} onChange={(e) => set("reference", e.target.value)} maxLength={80} />
          {f.payer === "ars" ? <>{" "}<input aria-label="Lote" placeholder="Lote" value={f.batch} onChange={(e) => set("batch", e.target.value)} maxLength={80} />{" "}
            <input aria-label="Motivo de glosa" placeholder="Motivo de glosa (si paga menos)" value={f.glosaReason} onChange={(e) => set("glosaReason", e.target.value)} maxLength={500} /></> : null}{" "}
          <button className="btn btn-primary btn-small" type="submit">Registrar pago</button>
        </form>
      ) : null}
      {d.glosas.length ? <>
        <h4>Glosas</h4>
        <ul>{d.glosas.map((g) => (
          <li key={g.id}>
            <strong>{money(g.amountCents)}</strong> · {GLOSA_LABEL[g.status] ?? g.status} · {g.reason}
            <small> — {g.events.map((e) => `${dateDr(e.at)}: ${GLOSA_LABEL[e.toStatus] ?? e.toStatus}${e.note ? ` (${e.note})` : ""}`).join(" → ")}</small>
            {canPay && (g.status === "abierta" || g.status === "reclamada") ? <>{" "}
              <input aria-label="Nota" placeholder="Nota" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
              {(g.status === "abierta" ? ["aceptada", "reclamada", "anulada"] : ["aceptada", "anulada"]).map((t) => <button className="btn btn-secondary btn-small" key={t} type="button" onClick={() => onGlosa(g.id, t, note)}>{t === "aceptada" ? "Aceptar" : t === "reclamada" ? "Reclamar de nuevo" : "Anular"}</button>)}
            </> : null}
          </li>))}</ul>
      </> : null}
    </section>
  );
}

/** Loads and acts on an encounter's payments. */
export function CobrosPanel({ api, id, canPay, onChanged }: { api: FactApi; id: string; canPay: boolean; onChanged: () => void }) {
  const [d, setD] = useState<Cobros | null>(null);
  const [msg, setMsg] = useState("");
  const load = useCallback(() => api.cobros(id).then(setD, (e) => setMsg(errText(e))), [api, id]);
  useEffect(() => { void load(); }, [load]);
  const run = (p: Promise<unknown>, ok: string) => p.then(() => { setMsg(ok); onChanged(); return load(); }, (e) => setMsg(errText(e)));
  if (!d) return msg ? <p role="alert">{msg}</p> : null;
  return <>
    <CobrosView d={d} canPay={canPay} onPay={(b) => run(api.pay(id, b), "Pago registrado.")} onSend={(b) => run(api.markSent(id, b), "Marcado como enviado.")} onGlosa={(g, s, n) => run(api.glosa(g, s, n), "Glosa actualizada.")} />
    {msg ? <p role="status">{msg}</p> : null}
  </>;
}

const BK = ["0-30", "31-60", "61-90", "+90"] as const;
/** Receivables table by age. */
export function CxcTable({ rows }: { rows: CxcRow[] }) {
  if (!rows.length) return <p>No hay cuentas por cobrar.</p>;
  const tot = (k: keyof CxcRow) => rows.reduce((a, r) => a + (r[k] as number), 0);
  return (
    <table className="fact-table">
      <thead><tr><th>ARS</th>{BK.map((b) => <th key={b}>{b} días</th>)}<th>Total</th><th>Glosa abierta</th><th>Encuentros</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.key}><td>{r.key === "pacientes" ? "Pacientes (copagos / particulares)" : r.key}</td>{BK.map((b) => <td key={b}>{money(r[b])}</td>)}<td><strong>{money(r.total)}</strong></td><td>{money(r.glosaAbierta)}</td><td>{r.encuentros}</td></tr>)}</tbody>
      <tfoot><tr><th>Total</th>{BK.map((b) => <th key={b}>{money(tot(b))}</th>)}<th>{money(tot("total"))}</th><th>{money(tot("glosaAbierta"))}</th><th>{tot("encuentros")}</th></tr></tfoot>
    </table>
  );
}

/** Accounts receivable. */
export function Cxc({ api, isOwner }: { api: FactApi; isOwner: boolean }) {
  const [corte, setCorte] = useState("");
  const [rows, setRows] = useState<CxcRow[] | null>(null);
  const [rem, setRem] = useState<Awaited<ReturnType<FactApi["reminders"]>> | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => { setRows(null); api.cxc(corte || undefined).then((r) => setRows(r.rows), (e) => setMsg(errText(e))); }, [api, corte]);
  useEffect(() => { api.reminders().then(setRem, () => {}); }, [api]);
  return (
    <section>
      <h2>Cuentas por cobrar</h2>
      <label>Fecha de corte <input type="date" value={corte} onChange={(e) => setCorte(e.target.value)} /></label>
      {msg ? <p role="alert">{msg}</p> : rows ? <CxcTable rows={rows} /> : <p aria-busy="true">Cargando…</p>}
      {rem ? <>
        <h3>Recordatorios</h3>
        <p>{rem.porEnviar.length} confirmado(s) sin enviar a la ARS tras {rem.enviarDias} días{rem.porEnviar.length ? `: #${rem.porEnviar.map((x) => x.number).join(", #")}` : ""}.</p>
        <p>{rem.porCobrar.length} enviado(s) sin cobrar tras {rem.cobrarDias} días{rem.porCobrar.length ? `: #${rem.porCobrar.map((x) => x.number).join(", #")}` : ""}.</p>
        {isOwner ? <form onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); api.saveSettings({ recordatorioEnvioDias: Number(f.get("e")), recordatorioCobroDias: Number(f.get("c")) }).then(() => api.reminders().then(setRem), (x) => setMsg(errText(x))); }}>
          <label>Recordar envío tras <input name="e" type="number" min={1} max={365} defaultValue={rem.enviarDias} /> días</label>{" "}
          <label>Recordar cobro tras <input name="c" type="number" min={1} max={365} defaultValue={rem.cobrarDias} /> días</label>{" "}
          <button className="btn btn-primary btn-small" type="submit">Guardar</button>
        </form> : null}
      </> : null}
    </section>
  );
}
