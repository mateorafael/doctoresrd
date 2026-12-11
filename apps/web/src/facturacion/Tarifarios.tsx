/** Fase 2 UI: catálogo de servicios + tarifarios (importador asistido, sin IA). Solo propietario/administrador edita. */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CHANGE_LABEL, dateDr, FIELD_LABEL, money, pct, ROW_STATUS_LABEL, type Analysis, type Ars, type FactApi, type ImportInfo, type ImportRow, type Service, type TariffVersion } from "./api";
import { errText } from "./errText";

const KIND_LABEL: Record<string, string> = { consulta: "Consulta", procedimiento: "Procedimiento", examen: "Examen", medicamento: "Medicamento", otro: "Otro" };

/** Service catalog. */
export function Catalogo({ api, isOwner }: { api: FactApi; isOwner: boolean }) {
  const [list, setList] = useState<Service[] | null>(null);
  const [f, setF] = useState({ code: "", description: "", kind: "consulta", particularPrice: "" });
  const [msg, setMsg] = useState("");
  const load = useCallback(() => api.services().then((r) => setList(r.services), (e) => setMsg(errText(e))), [api]);
  useEffect(() => { void load(); }, [load]);
  async function add(e: FormEvent) {
    e.preventDefault();
    try { await api.createService(f); setF({ ...f, code: "", description: "", particularPrice: "" }); setMsg("Servicio creado."); await load(); } catch (x) { setMsg(errText(x)); }
  }
  const upd = (id: string, b: Record<string, unknown>) => api.updateService(id, b).then(load, (x) => setMsg(errText(x)));
  return (
    <section>
      <h2>Catálogo de servicios</h2>
      <p><small>Empieza vacío. Los códigos y precios los defines tú; nada viene precargado.</small></p>
      {isOwner ? (
        <form onSubmit={add} className="fact-inline">
          <input placeholder="Código (opcional)" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} maxLength={40} />
          <input placeholder="Descripción" required value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={300} />
          <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <input placeholder="Precio particular RD$" value={f.particularPrice} onChange={(e) => setF({ ...f, particularPrice: e.target.value })} inputMode="decimal" />
          <button className="btn btn-primary btn-small" type="submit">Agregar</button>
        </form>
      ) : null}
      {msg ? <p role="status">{msg}</p> : null}
      {!list ? <p aria-busy="true">Cargando…</p> : !list.length ? <p>Aún no hay servicios.</p> : (
        <table className="fact-table">
          <thead><tr><th>Código</th><th>Descripción</th><th>Tipo</th><th>Precio particular</th><th>Activo</th></tr></thead>
          <tbody>
            {list.map((s) => (
              <tr key={s.id}>
                <td>{s.code ?? "—"}</td><td>{s.description}</td><td>{KIND_LABEL[s.kind] ?? s.kind}</td>
                <td>{isOwner ? <input defaultValue={s.particularPriceCents === null ? "" : (s.particularPriceCents / 100).toFixed(2)} placeholder="pendiente de configurar" onBlur={(e) => upd(s.id, { particularPrice: e.target.value })} /> : money(s.particularPriceCents)}</td>
                <td>{isOwner ? <input type="checkbox" checked={s.active} onChange={(e) => upd(s.id, { active: e.target.checked })} /> : s.active ? "Sí" : "No"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** Rows of an import (presentational; tested). */
export function ImportRows({ rows, services, onResolve }: { rows: ImportRow[]; services: Service[]; onResolve?: (row: number, b: Record<string, unknown>) => void }) {
  const name = (id: string | null) => services.find((s) => s.id === id)?.description ?? "—";
  return (
    <table className="fact-table">
      <thead><tr><th>Fila</th><th>Código</th><th>Descripción (archivo)</th><th>Tarifa</th><th>Cobertura</th><th>Copago</th><th>Estado</th><th>Servicio</th><th>Cambio</th><th></th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.row} data-status={r.status}>
            <td>{r.row}</td><td>{r.code ?? ""}</td><td>{r.description}</td>
            <td>{r.priceCents === null ? "" : money(r.priceCents)}</td><td>{r.coverageBp === null ? "" : pct(r.coverageBp)}</td><td>{r.copayCents === null ? "" : money(r.copayCents)}</td>
            <td>{ROW_STATUS_LABEL[r.status]}{r.error ? `: ${r.error}` : ""}{r.matchedBy ? ` (${r.matchedBy})` : ""}</td>
            <td>{r.status === "ok" ? name(r.serviceId) : r.suggestion ? `¿${r.suggestion.description}? ${r.suggestion.pct}%` : r.status === "revisar" ? "Sin coincidencia" : ""}</td>
            <td>{r.change ? `${CHANGE_LABEL[r.change]}${r.previousCents != null && r.change !== "igual" ? ` (antes ${money(r.previousCents)})` : ""}` : ""}</td>
            <td>
              {onResolve && r.status === "revisar" ? (
                <span>
                  {r.suggestion ? <button className="btn btn-secondary btn-small" type="button" onClick={() => onResolve(r.row, { action: "emparejar", serviceId: r.suggestion!.serviceId })}>Usar sugerencia</button> : null}
                  <select aria-label="Emparejar con" value="" onChange={(e) => e.target.value && onResolve(r.row, { action: "emparejar", serviceId: e.target.value })}>
                    <option value="">Emparejar con…</option>
                    {services.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.code ? `${s.code} · ` : ""}{s.description}</option>)}
                  </select>
                  <button className="btn btn-secondary btn-small" type="button" onClick={() => onResolve(r.row, { action: "crear" })}>Crear servicio</button>
                  <button className="btn btn-secondary btn-small" type="button" onClick={() => onResolve(r.row, { action: "descartar" })}>Descartar</button>
                </span>
              ) : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Tariff import wizard. */
function Wizard({ api, id, initial, onDone }: { api: FactApi; id: string; initial: Analysis; onDone: () => void }) {
  const [a, setA] = useState(initial);
  const [services, setServices] = useState<Service[]>([]);
  const [validFrom, setValidFrom] = useState(new Date().toISOString().slice(0, 10));
  const [msg, setMsg] = useState("");
  useEffect(() => { api.services().then((r) => setServices(r.services), () => {}); }, [api]);
  const run = (p: Promise<{ analysis: Analysis }>) => p.then((r) => { setA(r.analysis); setMsg(""); return api.services().then((s) => setServices(s.services)); }, (e) => setMsg(errText(e)));
  const header = a.headerRow ? a.preview[a.headerRow - 1] ?? [] : [];
  const setCol = (f: string, v: string) => { const m = { ...a.cols }; if (v === "") delete m[f]; else m[f] = Number(v); void run(api.patchImport(id, { mapping: m })); };
  const s = a.summary;
  return (
    <section>
      <h3>Revisar importación</h3>
      {a.detection.reasons.length ? <div role="alert">{a.detection.reasons.map((r) => <p key={r}>{r} Marca la fila de encabezados y el rango.</p>)}</div> : null}
      {a.sheets.length > 1 ? <label>Hoja <select value={a.sheet} onChange={(e) => void run(api.patchImport(id, { sheet: e.target.value, headerRow: null }))}>{a.sheets.map((n) => <option key={n}>{n}</option>)}</select></label> : null}
      <details open={!a.headerRow || a.detection.needsManual}>
        <summary>Hoja (primeras 40 filas) — haz clic en el número de fila para marcarla como encabezado</summary>
        <table className="fact-table fact-sheet">
          <tbody>{a.preview.map((r, i) => (
            <tr key={i} style={a.headerRow === i + 1 ? { fontWeight: "bold" } : undefined}>
              <th><button className="btn btn-secondary btn-small" type="button" onClick={() => void run(api.patchImport(id, { headerRow: i + 1, mapping: null }))}>{i + 1}</button></th>
              {r.map((c, j) => <td key={j}>{c}</td>)}
            </tr>
          ))}</tbody>
        </table>
      </details>
      {a.headerRow ? (
        <>
          <p>Encabezados en la fila {a.headerRow}. Última fila (opcional): <input type="number" min={a.headerRow + 1} defaultValue={a.endRow ?? ""} onBlur={(e) => void run(api.patchImport(id, { endRow: e.target.value ? Number(e.target.value) : null }))} /></p>
          <fieldset>
            <legend>Mapeo de columnas (se guarda para esta ARS)</legend>
            {Object.entries(FIELD_LABEL).map(([f, l]) => (
              <label key={f} style={{ marginRight: 12 }}>{l} <select value={a.cols[f] ?? ""} onChange={(e) => setCol(f, e.target.value)}><option value="">—</option>{header.map((h, i) => <option key={i} value={i}>{h || `Columna ${i + 1}`}</option>)}</select></label>
            ))}
            <label>Cobertura escrita como <select value={a.scale} onChange={(e) => void run(api.patchImport(id, { scale: e.target.value }))}><option value="auto">Detectar</option><option value="percent">80 = 80%</option><option value="fraction">0.8 = 80%</option></select></label>
          </fieldset>
          {a.mappingError ? <p role="alert">{a.mappingError}</p> : null}
          <p>Vista previa: {s.ok} OK · {s.revisar} a revisar · {s.error} con error · {s.descartadas} descartadas · {s.sube} suben · {s.baja} bajan · {s.nuevo} nuevas. {a.skipped ? `${a.skipped} filas ignoradas (títulos o encabezados repetidos).` : ""}</p>
          <ImportRows rows={a.rows} services={services} onResolve={(row, b) => void run(api.resolveRow(id, row, b))} />
          <p>
            <label>Vigente desde <input type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} /></label>{" "}
            <button className="btn btn-secondary btn-small" type="button" disabled={!s.ok} onClick={() => api.applyImport(id, validFrom).then((r) => { setMsg(`Aplicadas ${r.applied} tarifas. Las filas a revisar o con error no se aplicaron.`); onDone(); }, (e) => setMsg(errText(e)))}>Confirmar y aplicar {s.ok} tarifas</button>{" "}
            <button className="btn btn-secondary btn-small" type="button" onClick={() => api.discardImport(id).then(onDone, (e) => setMsg(errText(e)))}>Descartar importación</button>
          </p>
        </>
      ) : null}
      {msg ? <p role="status">{msg}</p> : null}
    </section>
  );
}

/** Reads a file as base64. */
const toBase64 = (f: File) => new Promise<string>((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, "")); r.onerror = ko; r.readAsDataURL(f); });

/** Tarifarios tab. */
export function Tarifarios({ api, isOwner }: { api: FactApi; isOwner: boolean }) {
  const [data, setData] = useState<{ versions: TariffVersion[]; imports: ImportInfo[] } | null>(null);
  const [ars, setArs] = useState<Ars[]>([]);
  const [up, setUp] = useState({ arsId: "", plan: "" });
  const [wiz, setWiz] = useState<{ id: string; analysis: Analysis } | null>(null);
  const [msg, setMsg] = useState("");
  const load = useCallback(() => api.tariffs().then(setData, (e) => setMsg(errText(e))), [api]);
  useEffect(() => { void load(); api.ars().then((r) => setArs(r.ars), () => {}); }, [api, load]);
  const arsName = (id: string) => ars.find((x) => x.id === id)?.name ?? id;
  async function upload(f: File | undefined) {
    if (!f || !up.arsId) return setMsg("Elige la ARS antes de subir el archivo.");
    if (f.size > 4 * 1024 * 1024) return setMsg("El archivo supera 4 MB.");
    try { const r = await api.importFile({ ...up, fileName: f.name, fileBase64: await toBase64(f) }); setWiz({ id: r.import.id, analysis: r.analysis }); } catch (e) { setMsg(errText(e)); }
  }
  if (wiz) return <Wizard api={api} id={wiz.id} initial={wiz.analysis} onDone={() => { setWiz(null); void load(); }} />;
  return (
    <section>
      <h2>Tarifarios por ARS</h2>
      {isOwner ? (
        <fieldset>
          <legend>Importar tarifario (CSV o Excel .xlsx)</legend>
          <label>ARS <select value={up.arsId} onChange={(e) => setUp({ ...up, arsId: e.target.value })}><option value="">Elige…</option>{ars.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>{" "}
          <label>Plan (vacío = todos) <input value={up.plan} onChange={(e) => setUp({ ...up, plan: e.target.value })} maxLength={80} /></label>{" "}
          <input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => void upload(e.target.files?.[0])} />
          <p><small>PDF y fotos no se importan. Nada se aplica hasta que confirmes.</small></p>
        </fieldset>
      ) : null}
      {msg ? <p role="status">{msg}</p> : null}
      {!data ? <p aria-busy="true">Cargando…</p> : (
        <>
          {!data.versions.length ? <p>No hay tarifarios aplicados. Sin tarifario, los cargos con ARS quedan "pendiente de configurar".</p> : (
            <table className="fact-table">
              <thead><tr><th>ARS</th><th>Plan</th><th>Versión</th><th>Vigente desde</th><th>Tarifas</th><th>Estado</th><th></th></tr></thead>
              <tbody>{data.versions.map((v) => (
                <tr key={v.id}><td>{arsName(v.arsId)}</td><td>{v.plan || "Todos"}</td><td>{v.version}</td><td>{dateDr(v.validFrom)}</td><td>{v.items}</td><td>{v.status === "aplicada" ? "Aplicada" : "Revertida"}</td>
                  <td>{isOwner && v.status === "aplicada" ? <button className="btn btn-secondary btn-small" type="button" onClick={() => confirm("¿Revertir esta importación completa?") && api.revertVersion(v.id).then(load, (e) => setMsg(errText(e)))}>Revertir</button> : null}</td></tr>
              ))}</tbody>
            </table>
          )}
          {data.imports.some((i) => i.status === "borrador") && isOwner ? (
            <><h3>Importaciones sin terminar</h3><ul>{data.imports.filter((i) => i.status === "borrador").map((i) => (
              <li key={i.id}>{arsName(i.arsId)} · {i.fileName} <button className="btn btn-secondary btn-small" type="button" onClick={() => api.getImport(i.id).then((r) => setWiz({ id: i.id, analysis: r.analysis }), (e) => setMsg(errText(e)))}>Continuar</button></li>
            ))}</ul></>
          ) : null}
        </>
      )}
    </section>
  );
}
