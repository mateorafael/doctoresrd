/** Fase 7 — dashboard mensual por entidad: vistas Todos / Con seguro / Particulares, filtro de fechas, gráfico y Excel. */
import { useEffect, useState } from "react";
import { money, type DashView, type Dashboard as D, type FactApi } from "./api";
import { errText } from "./errText";

const VIEW_LABEL: Record<DashView, string> = { todos: "Consolidado", seguro: "Con seguro", particular: "Particulares" };
const KPIS: [keyof D["totales"], string, DashView[]][] = [
  ["ingresosBrutosCents", "Ingresos brutos", ["todos", "seguro", "particular"]],
  ["facturadoArsCents", "Facturado ARS", ["todos", "seguro"]],
  ["cobradoArsCents", "Cobrado ARS", ["todos", "seguro"]],
  ["pendienteArsCents", "Pendiente ARS", ["todos", "seguro"]],
  ["copagosCents", "Copagos", ["todos", "seguro"]],
  ["particularesCents", "Particulares", ["todos", "particular"]],
  ["notasCreditoCents", "Notas de crédito", ["todos", "seguro", "particular"]],
  ["netoCents", "Neto cobrado", ["todos", "seguro", "particular"]],
  ["comprobantesAceptadosCents", "Comprobantes aceptados (neto)", ["todos", "seguro", "particular"]],
];

/** Two-digit padding. */
const pad = (n: number) => String(n).padStart(2, "0");
/** First and last day of the month. */
export function monthBounds(now = new Date()): { desde: string; hasta: string; mes: string } {
  const rd = new Date(now.getTime() - 4 * 3_600_000);
  const y = rd.getUTCFullYear(), m = rd.getUTCMonth() + 1;
  return { desde: `${y}-${pad(m)}-01`, hasta: `${y}-${pad(m)}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`, mes: `${y}-${pad(m)}` };
}

/** Dashboard totals. */
export function DashboardView({ d }: { d: D }) {
  if (d.encuentros === 0) return <p role="status">No hay encuentros facturados en este rango.</p>;
  const max = Math.max(1, ...d.serie.map((s) => s.arsCents + s.particularCents));
  return (
    <div>
      <ul aria-label="Indicadores">
        {KPIS.filter((k) => k[2].includes(d.vista)).map(([k, l]) => <li key={k}><strong>{l}:</strong> {money(d.totales[k])}</li>)}
        <li><strong>Pacientes atendidos:</strong> {d.pacientes}</li>
        <li><strong>Encuentros:</strong> {d.encuentros}</li>
      </ul>
      <figure aria-label="Ingresos por día">
        <svg role="img" width={Math.max(120, d.serie.length * 14)} height={110} aria-label={`Ingresos por día del ${d.desde} al ${d.hasta}`}>
          {d.serie.map((s, i) => {
            const ha = Math.round((s.arsCents / max) * 100), hp = Math.round((s.particularCents / max) * 100);
            return <g key={s.fecha}><title>{`${s.fecha}: seguro ${money(s.arsCents)}, particular ${money(s.particularCents)}`}</title>
              <rect x={i * 14} y={105 - ha - hp} width={10} height={ha} fill="#2b6cb0" /><rect x={i * 14} y={105 - hp} width={10} height={hp} fill="#38a169" /></g>;
          })}
        </svg>
        <figcaption>Azul: con seguro · Verde: particulares</figcaption>
      </figure>
      {d.porArs.length > 0 && <table><caption>Desglose por ARS</caption><thead><tr><th>ARS</th><th>Encuentros</th><th>Facturado</th><th>Cobrado</th><th>Pendiente</th></tr></thead>
        <tbody>{d.porArs.map((r) => <tr key={r.arsId}><td>{r.arsId}</td><td>{r.encuentros}</td><td>{money(r.facturadoCents)}</td><td>{money(r.cobradoCents)}</td><td>{money(r.pendienteCents)}</td></tr>)}</tbody></table>}
      {d.cie10.length > 0 && <table><caption>CIE-10 frecuentes</caption><thead><tr><th>Código</th><th>Descripción</th><th>Encuentros</th></tr></thead>
        <tbody>{d.cie10.map((c) => <tr key={c.code}><td>{c.code}</td><td>{c.description}</td><td>{c.n}</td></tr>)}</tbody></table>}
    </div>
  );
}

/** Dashboard tab. */
export function Dashboard({ api }: { api: FactApi }) {
  const b = monthBounds();
  const [desde, setDesde] = useState(b.desde), [hasta, setHasta] = useState(b.hasta), [mes, setMes] = useState(b.mes);
  const [vista, setVista] = useState<DashView>("todos");
  const [d, setD] = useState<D | null>(null), [msg, setMsg] = useState("");
  const [reports, setReports] = useState<{ id: string; period: string }[]>([]);
  useEffect(() => { api.dashboard(desde, hasta, vista).then((x) => { setD(x); setMsg(""); }).catch((e) => setMsg(errText(e))); }, [api, desde, hasta, vista]);
  useEffect(() => { api.monthlyReports().then((r) => setReports(r.reports)).catch(() => setReports([])); }, [api]);
  const dl = async (path: string, name: string) => {
    try { const { blob } = await api.blob(path); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href); } catch (e) { setMsg(errText(e)); }
  };
  return (
    <section aria-label="Dashboard">
      <div role="tablist" aria-label="Vista">
        {(Object.keys(VIEW_LABEL) as DashView[]).map((v) => <button className="btn btn-secondary btn-small" key={v} type="button" role="tab" aria-selected={v === vista} onClick={() => setVista(v)}>{VIEW_LABEL[v]}</button>)}
      </div>
      <label>Desde <input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></label>
      <label>Hasta <input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></label>
      {msg && <p role="alert">{msg}</p>}
      {d ? <DashboardView d={d} /> : !msg && <p>Cargando…</p>}
      <h4>Excel mensual</h4>
      <label>Mes <input type="month" value={mes} onChange={(e) => setMes(e.target.value)} /></label>
      <button className="btn btn-secondary btn-small" type="button" onClick={() => void dl(`/dashboard/excel?mes=${mes}&vista=${vista}`, `facturacion-${mes}-${vista}.xlsx`)}>Descargar Excel ({VIEW_LABEL[vista]})</button>
      <p>Hojas: resumen, detalle con e-NCF, ARS, particulares, CxC, glosas y notas de crédito (columnas para el reporte de ventas DGII).</p>
      {reports.length === 0 ? <p>Aún no hay Excel autogenerados (se crean el día 1 de cada mes).</p> :
        <ul aria-label="Excel autogenerados">{reports.map((r) => <li key={r.id}>{r.period} <button className="btn btn-secondary btn-small" type="button" onClick={() => void dl(`/reportes/mensuales/${r.id}/xlsx`, `facturacion-${r.period}.xlsx`)}>Descargar</button></li>)}</ul>}
    </section>
  );
}
