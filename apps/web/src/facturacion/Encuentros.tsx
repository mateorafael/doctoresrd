/** Fase 3B — pantalla de facturación: lista precalculada, detalle, avisos accionables, confirmar uno o en lote. */
import { useCallback, useEffect, useState } from "react";
import { AUTH_LABEL, BLOCKING_FLAGS, dateDr, FLAG_LABEL, money, pct, STATUS_LABEL, TYPE_LABEL, type Detail, type Encounter, type FactApi, type Service, type Summary } from "./api";
import { errText } from "./errText";
import { CobroBadge, CobrosPanel } from "./Cobros";
import { ClaimPanel } from "./Reclamaciones";

/** "Cubre ARS" se muestra como deducción. */
export const deduction = (c: number) => (c ? `−${money(c)}` : money(0));

/** Encounter warnings. */
function FlagList({ flags }: { flags: string[] }) {
  if (!flags.length) return null;
  return <span>{flags.map((f) => <span key={f} className={BLOCKING_FLAGS.has(f) ? "fact-flag fact-flag-block" : "fact-flag"}>⚠ {FLAG_LABEL[f] ?? f} </span>)}</span>;
}

/** Billing list (presentational; tested). */
export function BillingTable({ rows, selected, onToggle, onOpen }: { rows: Encounter[]; selected?: Set<string>; onToggle?: (id: string) => void; onOpen?: (e: Encounter) => void }) {
  if (!rows.length) return <p>No hay encuentros con estos filtros.</p>;
  return (
    <table className="fact-table">
      <thead><tr><th></th><th>#</th><th>Fecha</th><th>Paciente</th><th>Tipo</th><th>ARS / plan</th><th>Total</th><th>Cubre ARS</th><th>Paciente paga</th><th>Avisos</th><th>Estado</th></tr></thead>
      <tbody>
        {rows.map((e) => {
          const c: Summary | undefined = e.calculo;
          return (
            <tr key={e.id}>
              <td>{onToggle && c?.confirmable && e.status === "sin_facturar" ? <input type="checkbox" aria-label={`Seleccionar ${e.number}`} checked={selected?.has(e.id) ?? false} onChange={() => onToggle(e.id)} /> : null}</td>
              <td><button type="button" className="link" onClick={() => onOpen?.(e)}>{e.number}</button></td>
              <td>{dateDr(e.serviceDate)}</td><td>{e.patientName ?? "—"}</td><td>{TYPE_LABEL[e.type] ?? e.type}</td>
              <td>{c?.mode === "particular" ? "Particular" : e.arsId ? `${e.arsId}${e.plan ? ` · ${e.plan}` : ""}` : "Particular"}</td>
              <td>{c ? money(c.tarifaCents) : ""}</td><td>{c ? deduction(c.cubreArsCents) : ""}</td><td>{c ? money(c.pacientePagaCents) : ""}</td>
              <td><FlagList flags={c?.flags ?? []} /></td>
              <td>{STATUS_LABEL[e.status] ?? e.status}{e.status !== "sin_facturar" ? <> <CobroBadge c={e.cobro} /></> : null}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Encounter detail and editing. */
function DetailView({ api, id, canEdit, onClose }: { api: FactApi; id: string; canEdit: boolean; onClose: (changed: boolean) => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [services, setServices] = useState<Service[]>([]);
  const [manual, setManual] = useState<Record<string, { price: string; coverage: string; copay: string; reason: string }>>({});
  const [auth, setAuth] = useState("");
  const [dx, setDx] = useState("");
  const [msg, setMsg] = useState("");
  const [changed, setChanged] = useState(false);
  const load = useCallback(() => api.encounter(id).then((r) => { setD(r); setAuth(r.encounter.authorizationNumber ?? ""); setDx([r.encounter.dxPrimary, ...r.encounter.dxSecondary].filter(Boolean).join(", ")); }, (e) => setMsg(errText(e))), [api, id]);
  useEffect(() => { void load(); api.services().then((r) => setServices(r.services), () => {}); }, [api, load]);
  if (!d) return <p aria-busy="true">{msg || "Cargando…"}</p>;
  const e = d.encounter, c = d.calculo, open = e.status === "sin_facturar" && canEdit;
  const act = (p: Promise<unknown>, ok?: string) => p.then(() => { setChanged(true); setMsg(ok ?? ""); return load(); }, (x) => setMsg(errText(x)));
  const rows = e.status === "sin_facturar" ? c.lines.map((l) => ({ ...l, manualReason: null as string | null })) : d.charges.map((ch) => ({ ...ch, id: ch.lineId, flags: [] as string[], unitCents: ch.unitCents as number | null }));
  const tot = e.status === "sin_facturar" ? c : d.resumen;
  return (
    <section className="fact-detail">
      <button className="btn btn-secondary btn-small" type="button" onClick={() => onClose(changed)}>← Volver a la lista</button>
      <h3>Encuentro #{e.number} · {dateDr(e.serviceDate)} · {TYPE_LABEL[e.type] ?? e.type} · {STATUS_LABEL[e.status] ?? e.status}</h3>
      <p>Paciente: <strong>{e.patientName ?? "—"}</strong></p>
      <p>Cobertura: {tot.mode === "particular" ? "Particular" : `${c.arsId ?? e.arsId ?? "—"}${c.plan ? ` · plan ${c.plan}` : ""}`}
        {open && c.mode === "ars" ? <> <button className="btn btn-secondary btn-small" type="button" onClick={() => act(api.patchEncounter(id, { billAs: "particular" }))}>Facturar como particular</button></> : null}
        {open && e.billAs === "particular" && d.insurances.length ? <> <button className="btn btn-secondary btn-small" type="button" onClick={() => act(api.patchEncounter(id, { billAs: null }))}>Usar seguro</button></> : null}
      </p>
      <p>
        Autorización: {AUTH_LABEL[e.authorizationStatus] ?? e.authorizationStatus}{" "}
        {open ? (<>
          <input aria-label="Número de autorización" value={auth} onChange={(x) => setAuth(x.target.value)} placeholder="Número" maxLength={60} />{" "}
          <button className="btn btn-secondary btn-small" type="button" onClick={() => act(api.patchEncounter(id, { authorizationNumber: auth }), "Autorización guardada.")}>Guardar</button>{" "}
          <button className="btn btn-secondary btn-small" type="button" onClick={() => act(api.patchEncounter(id, { authorizationStatus: "no_requerida", authorizationNumber: null }))}>No requerida</button>
        </>) : e.authorizationNumber ? `(${e.authorizationNumber})` : null}
      </p>
      <p>Diagnósticos (CIE-10): {open ? (<><input aria-label="Diagnósticos" value={dx} onChange={(x) => setDx(x.target.value)} placeholder="Principal, secundarios…" />{" "}
        <button className="btn btn-secondary btn-small" type="button" onClick={() => { const [p, ...s] = dx.split(/[,;\s]+/).filter(Boolean); void act(api.patchEncounter(id, { dxPrimary: p ?? null, dxSecondary: s }), "Diagnósticos guardados."); }}>Guardar</button></>) : [e.dxPrimary, ...e.dxSecondary].filter(Boolean).join(", ") || "Sin CIE-10"}</p>
      <FlagList flags={tot.flags} />
      <table className="fact-table">
        <thead><tr><th>Servicio</th><th>Cant.</th><th>Tarifa</th><th>Cobertura</th><th>Cubre ARS</th><th>Paciente paga</th><th>Avisos / acciones</th></tr></thead>
        <tbody>
          {rows.map((l, i) => {
            const m = manual[l.id ?? ""] ?? { price: "", coverage: "", copay: "", reason: "" };
            const setM = (k: keyof typeof m, v: string) => setManual({ ...manual, [l.id!]: { ...m, [k]: v } });
            const needsPrice = l.flags.includes("sin_tarifa") || l.flags.includes("cobertura_pendiente");
            return (
              <tr key={l.id ?? i}>
                <td>{l.description}{l.source === "manual" ? " (tarifa manual)" : ""}</td><td>{l.quantity}</td>
                <td>{l.unitCents === null ? "pendiente de configurar" : money(l.tarifaCents)}</td><td>{tot.mode === "particular" ? "—" : pct(l.coverageBp)}{l.copayCents ? ` · copago ${money(l.copayCents)}` : ""}</td>
                <td>{deduction(l.cubreArsCents)}</td><td>{money(l.pacientePagaCents)}</td>
                <td>
                  <FlagList flags={l.flags} />
                  {open && needsPrice ? (
                    <span>
                      {!e.lines.find((x) => x.id === l.id)?.serviceId ? (
                        <select aria-label="Servicio del catálogo" value="" onChange={(x) => x.target.value && act(api.patchLine(id, l.id!, { serviceId: x.target.value }))}>
                          <option value="">Elegir servicio…</option>{services.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.code ? `${s.code} · ` : ""}{s.description}</option>)}
                        </select>
                      ) : null}
                      <input aria-label="Tarifa manual" placeholder="Tarifa RD$" value={m.price} onChange={(x) => setM("price", x.target.value)} size={9} />
                      {tot.mode === "ars" ? <input aria-label="Cobertura %" placeholder="% cubre" value={m.coverage} onChange={(x) => setM("coverage", x.target.value)} size={5} /> : null}
                      <input aria-label="Motivo" placeholder="Motivo (obligatorio)" value={m.reason} onChange={(x) => setM("reason", x.target.value)} />
                      <button className="btn btn-secondary btn-small" type="button" disabled={!m.reason.trim()} onClick={() => act(api.patchLine(id, l.id!, { manual: { price: m.price, coverage: m.coverage, copay: m.copay, reason: m.reason } }))}>Aplicar</button>
                    </span>
                  ) : null}
                  {open && l.source === "manual" ? <button className="btn btn-secondary btn-small" type="button" onClick={() => act(api.patchLine(id, l.id!, { manual: null }))}>Quitar tarifa manual</button> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot><tr><th colSpan={2}>Total</th><th>{money(tot.tarifaCents)}</th><th></th><th>{deduction(tot.cubreArsCents)}</th><th>{money(tot.pacientePagaCents)}</th><th></th></tr></tfoot>
      </table>
      {open ? <p><button className="btn btn-secondary btn-small" type="button" disabled={!c.confirmable} onClick={() => act(api.confirm(id), "Encuentro confirmado.")}>Confirmar cargos</button>{!c.confirmable ? " Resuelve los avisos marcados para confirmar." : ""}</p> : null}
      {msg ? <p role="status">{msg}</p> : null}
      {e.status !== "sin_facturar" && e.status !== "anulado" ? <CobrosPanel api={api} id={id} canPay={canEdit} onChanged={() => setChanged(true)} /> : null}
      {e.arsId && e.status !== "sin_facturar" && e.status !== "anulado" ? <ClaimPanel api={api} id={id} canAct={canEdit} /> : null}
    </section>
  );
}

/** Encuentros tab. */
export function Encuentros({ api, canEdit = true }: { api: FactApi; canEdit?: boolean }) {
  const [q, setQ] = useState<Record<string, string>>({ estado: "sin_facturar" });
  const [text, setText] = useState("");
  const [data, setData] = useState<{ total: number; encounters: Encounter[] } | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [tick, setTick] = useState(0);
  // "q" is a fresh object on every filter change; its JSON is the stable dependency.
  const qKey = JSON.stringify(q);
  useEffect(() => { setData(null); api.encounters(JSON.parse(qKey) as Record<string, string>).then((r) => { setData(r); setSel(new Set()); }, (e) => setMsg(errText(e))); }, [api, qKey, tick]);
  const set = (k: string, v: string) => setQ((o) => { const n = { ...o, [k]: v }; if (!v) delete n[k]; return n; });
  if (open) return <DetailView api={api} id={open} canEdit={canEdit} onClose={(ch) => { setOpen(null); if (ch) setTick((t) => t + 1); }} />;
  const needle = text.trim().toLocaleLowerCase("es");
  const rows = (data?.encounters ?? []).filter((e) => !needle || (e.patientName ?? "").toLocaleLowerCase("es").includes(needle));
  const ready = rows.filter((e) => e.status === "sin_facturar" && e.calculo?.confirmable);
  async function batch() {
    try {
      const r = await api.confirmBatch([...sel]);
      const skipped = r.results.filter((x) => !x.ok).length;
      setMsg(`${r.confirmed} confirmado(s).${skipped ? ` ${skipped} no se confirmaron (revisa sus avisos).` : ""}`);
      setTick((t) => t + 1);
    } catch (e) { setMsg(errText(e)); }
  }
  return (
    <section>
      <h2>Encuentros por facturar</h2>
      <div className="fact-filters">
        <label>Desde <input type="date" value={q.desde ?? ""} onChange={(e) => set("desde", e.target.value)} /></label>
        <label> Hasta <input type="date" value={q.hasta ?? ""} onChange={(e) => set("hasta", e.target.value)} /></label>
        <label> Paciente <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Nombre" /></label>
        <label> Estado <select value={q.estado ?? ""} onChange={(e) => set("estado", e.target.value)}><option value="">Todos</option>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label> Tipo <select value={q.tipo ?? ""} onChange={(e) => set("tipo", e.target.value)}><option value="">Todos</option>{Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      </div>
      {canEdit && ready.length ? (
        <p>
          <button className="btn btn-secondary btn-small" type="button" onClick={() => setSel(sel.size === ready.length ? new Set() : new Set(ready.map((e) => e.id)))}>{sel.size === ready.length ? "Quitar selección" : `Seleccionar los ${ready.length} listos`}</button>{" "}
          <button className="btn btn-secondary btn-small" type="button" disabled={!sel.size} onClick={() => void batch()}>Confirmar {sel.size} seleccionado(s)</button>
        </p>
      ) : null}
      {msg ? <p role="status">{msg}</p> : null}
      {data ? <><p>{data.total} encuentro(s){data.total > 50 ? " (mostrando 50)" : ""}</p><BillingTable rows={rows} selected={sel} onToggle={canEdit ? (id) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }) : undefined} onOpen={(e) => setOpen(e.id)} /></> : <p aria-busy="true">Cargando…</p>}
    </section>
  );
}
