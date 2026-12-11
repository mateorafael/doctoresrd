/** Fase 6 — reclamación ARS: panel por encuentro (individual + adjuntos por referencia) y lotes mensuales por ARS (PDF/CSV). */
import { useEffect, useState } from "react";
import { ATTACH_LABEL, dateDr, money, type ClaimBatch, type ClaimInfo, type FactApi } from "./api";
import { errText } from "./errText";

/** Downloads a file. */
async function save(api: FactApi, path: string, name: string) {
  const { blob } = await api.blob(path);
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href);
}

/** Claim of an encounter. */
export function ClaimView({ c, canAct, onCreate, onPdf, onAttach, onDetach }: { c: ClaimInfo; canAct: boolean; onCreate: () => void; onPdf: (id: string) => void; onAttach: (kind: string, reference: string) => void; onDetach: (id: string) => void }) {
  return (
    <section aria-label="Reclamación ARS">
      <h4>Reclamación ARS</h4>
      {c.reclamable ? <p>{`Monto a pagar por la ARS: ${money(c.cubreArsCents)}`}</p> : <p role="status">No reclamable: {c.motivo}</p>}
      {canAct && c.reclamable && <button className="btn btn-secondary btn-small" type="button" onClick={onCreate}>Generar reclamación</button>}
      {c.claims.length > 0 && <ul>{c.claims.map((x) => <li key={x.id}>{dateDr(x.createdAt)} — e-NCF {x.encf} — {money(x.cubreArsCents)}{x.batchId ? " (en lote)" : ""} <button className="btn btn-secondary btn-small" type="button" onClick={() => onPdf(x.id)}>PDF</button></li>)}</ul>}
      <p>Adjuntos (referencias, no se guardan archivos):</p>
      <ul>{c.attachments.map((a) => <li key={a.id}>{ATTACH_LABEL[a.kind] ?? a.kind}: {a.reference} {canAct && <button className="btn btn-secondary btn-small" type="button" onClick={() => onDetach(a.id)}>Quitar</button>}</li>)}</ul>
      {canAct && (
        <form onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); onAttach(String(f.get("kind")), String(f.get("ref") ?? "")); e.currentTarget.reset(); }}>
          <select name="kind" aria-label="Tipo de adjunto">{Object.entries(ATTACH_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <input name="ref" aria-label="Referencia" placeholder="Ej.: orden del expediente del 10/03" maxLength={200} required />
          <button className="btn btn-primary btn-small" type="submit">Agregar adjunto</button>
        </form>
      )}
    </section>
  );
}

/** Loads an encounter's claim. */
export function ClaimPanel({ api, id, canAct }: { api: FactApi; id: string; canAct: boolean }) {
  const [c, setC] = useState<ClaimInfo | null>(null);
  const [msg, setMsg] = useState("");
  const load = () => api.claim(id).then(setC, (e) => setMsg(errText(e)));
  useEffect(() => { void load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = (p: Promise<unknown>) => p.then(load, (e) => setMsg(errText(e)));
  return <>{msg && <p role="alert">{msg}</p>}{c && <ClaimView c={c} canAct={canAct} onCreate={() => run(api.claimCreate(id))} onPdf={(cid) => run(save(api, `/reclamaciones/${cid}/pdf`, `reclamacion-${cid}.pdf`))} onAttach={(kind, reference) => run(api.attachAdd(id, { kind, reference }))} onDetach={(aid) => run(api.attachDel(id, aid))} />}</>;
}

/** Claim batches table. */
export function BatchTable({ rows, onFile }: { rows: ClaimBatch[]; onFile: (b: ClaimBatch, fmt: "pdf" | "csv") => void }) {
  if (!rows.length) return <p>Aún no hay lotes.</p>;
  return (
    <table className="fact-table">
      <thead><tr><th>Periodo</th><th>ARS</th><th>Incluidos</th><th>Monto ARS</th><th>No incluidos y por qué</th><th /></tr></thead>
      <tbody>{rows.map((b) => (
        <tr key={b.id}>
          <td>{b.period}</td><td>{b.arsId}</td><td>{b.included}</td><td>{money(b.cubreArsCents)}</td>
          <td>{b.excluded.length ? b.excluded.map((x) => `#${x.number}: ${x.motivo}`).join("; ") : "—"}</td>
          <td><button className="btn btn-secondary btn-small" type="button" onClick={() => onFile(b, "pdf")}>PDF</button><button className="btn btn-secondary btn-small" type="button" onClick={() => onFile(b, "csv")}>CSV</button></td>
        </tr>
      ))}</tbody>
    </table>
  );
}

/** Reclamaciones tab. */
export function Reclamaciones({ api, isOwner }: { api: FactApi; isOwner: boolean }) {
  const [rows, setRows] = useState<ClaimBatch[] | null>(null);
  const [msg, setMsg] = useState("");
  const [tpl, setTpl] = useState<{ defaultTitle: string } | null>(null);
  const load = () => api.batches().then((r) => setRows(r.batches), (e) => setMsg(errText(e)));
  useEffect(() => { void load(); if (isOwner) api.templates().then(setTpl, () => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const prev = new Date(Date.now() - 4 * 3600_000); prev.setUTCDate(0);
  return (
    <section>
      <form aria-label="Generar lote" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); setMsg(""); api.batchCreate({ arsId: String(f.get("ars")).trim(), periodo: String(f.get("p")) }).then((r) => { setMsg(`Lote generado: ${r.included} incluido(s), ${r.excluded.length} no incluido(s).`); void load(); }, (x) => setMsg(errText(x))); }}>
        <label>ARS (identificador) <input name="ars" required /></label>
        <label>Mes <input name="p" type="month" required defaultValue={prev.toISOString().slice(0, 7)} /></label>
        <button className="btn btn-primary btn-small" type="submit">Generar lote mensual</button>
      </form>
      {msg && <p role="status">{msg}</p>}
      {rows ? <BatchTable rows={rows} onFile={(b, fmt) => void save(api, `/reclamaciones/lotes/${b.id}/${fmt}`, `lote-${b.arsId}-${b.period}.${fmt}`).catch((x) => setMsg(errText(x)))} /> : <p>Cargando…</p>}
      {isOwner && tpl && (
        <details><summary>Plantilla de reclamación</summary>
          <form onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); api.templateSave({ arsId: String(f.get("ars") ?? "").trim(), title: f.get("t"), intro: f.get("i"), footer: f.get("f") }).then(() => setMsg("Plantilla guardada"), (x) => setMsg(errText(x))); }}>
            <label>ARS (vacío = genérica) <input name="ars" /></label>
            <label>Título <input name="t" placeholder={tpl.defaultTitle} /></label>
            <label>Texto inicial <input name="i" /></label>
            <label>Pie <input name="f" /></label>
            <button className="btn btn-primary btn-small" type="submit">Guardar plantilla</button>
          </form>
        </details>
      )}
    </section>
  );
}
