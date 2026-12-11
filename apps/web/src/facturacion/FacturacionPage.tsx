/**
 * Facturación page (owner and auxiliar): entity setup and tabs.
 */
import { Dashboard } from "./Dashboard";
import { Reclamaciones } from "./Reclamaciones";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { isOwnerSession } from "../auxiliares/api";
import { AUTH_LABEL, dateDr, factApi, STATUS_LABEL, TYPE_LABEL, type Ars, type Encounter, type Entity, type FactApi, type FactKind } from "./api";

import { errText } from "./errText";
import { Catalogo, Tarifarios } from "./Tarifarios";
import { Cxc } from "./Cobros";
import { Comprobantes } from "./Comprobantes";
import { Encuentros } from "./Encuentros";
export { errText };

/** Encounter table (presentational; tested). */
export function EncounterTable({ rows, onOpen }: { rows: Encounter[]; onOpen?: (e: Encounter) => void }) {
  if (!rows.length) return <p>No hay encuentros en este rango.</p>;
  return (
    <table className="fact-table">
      <thead>
        <tr><th>#</th><th>Fecha</th><th>Paciente</th><th>Tipo</th><th>Servicios</th><th>Diagnóstico</th><th>ARS / plan</th><th>Autorización</th><th>Estado</th></tr>
      </thead>
      <tbody>
        {rows.map((e) => (
          <tr key={e.id} onClick={() => onOpen?.(e)} style={onOpen ? { cursor: "pointer" } : undefined}>
            <td>{e.number}</td>
            <td>{dateDr(e.serviceDate)}</td>
            <td>{e.patientName ?? "—"}</td>
            <td>{TYPE_LABEL[e.type] ?? e.type}</td>
            <td>{e.lines.map((l) => `${l.description}${l.quantity !== 1 || !l.quantityRecorded ? ` ×${l.quantity}${l.quantityRecorded ? "" : " (cantidad no registrada)"}` : ""}`).join("; ")}</td>
            <td>{[e.dxPrimary, ...e.dxSecondary].filter(Boolean).join(", ") || "Sin CIE-10"}</td>
            <td>{e.arsId ? `${e.arsId}${e.plan ? ` · ${e.plan}` : ""}` : "Particular"}</td>
            <td>{AUTH_LABEL[e.authorizationStatus] ?? e.authorizationStatus}{e.authorizationNumber ? ` (${e.authorizationNumber})` : ""}</td>
            <td>{STATUS_LABEL[e.status] ?? e.status}{e.notes.length ? " ⚠" : ""}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Reads a file as a data URL. */
const fileToDataUrl = (f: File) => new Promise<string>((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = ko; r.readAsDataURL(f); });

/** Billing entity form (RNC, address, logo). */
function EntidadForm({ api, entity, onSaved }: { api: FactApi; entity: Entity; onSaved: (e: Entity) => void }) {
  const [f, setF] = useState({ name: entity.name, rnc: entity.rnc ?? "", cedula: entity.cedula ?? "", licenseNumber: entity.licenseNumber ?? "", address: entity.address ?? "", phone: entity.phone ?? "" });
  const [imgs, setImgs] = useState<{ logo?: string; stamp?: string }>({});
  const [ars, setArs] = useState<Ars[]>([]);
  const [msg, setMsg] = useState("");
  useEffect(() => { api.ars().then((r) => setArs(r.ars), () => {}); }, [api]);
  async function save(e: FormEvent) {
    e.preventDefault();
    try {
      const r = await api.saveEntity({ ...f, ...imgs });
      onSaved(r.entity);
      setMsg("Datos fiscales guardados.");
    } catch (x) { setMsg(errText(x)); }
  }
  const field = (k: keyof typeof f, label: string, extra: Record<string, unknown> = {}) => (
    <label style={{ display: "block" }}>{label} <input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...extra} /></label>
  );
  return (
    <section>
      <h2>Datos fiscales de la entidad</h2>
      <form onSubmit={save}>
        {field("name", "Nombre o razón social", { required: true, maxLength: 160 })}
        {field("rnc", "RNC", { inputMode: "numeric", placeholder: "9 u 11 dígitos" })}
        {field("cedula", "Cédula (médico persona física)", { inputMode: "numeric" })}
        {field("licenseNumber", "Exequátur / licencia")}
        {field("address", "Dirección")}
        {field("phone", "Teléfono")}
        <label style={{ display: "block" }}>Logo (PNG/JPEG, máx. 300 KB) <input type="file" accept="image/png,image/jpeg" onChange={async (e) => { const x = e.target.files?.[0]; if (x) { const d = await fileToDataUrl(x); setImgs((o) => ({ ...o, logo: d })); } }} /></label>
        <label style={{ display: "block" }}>Sello (PNG/JPEG, máx. 300 KB) <input type="file" accept="image/png,image/jpeg" onChange={async (e) => { const x = e.target.files?.[0]; if (x) { const d = await fileToDataUrl(x); setImgs((o) => ({ ...o, stamp: d })); } }} /></label>
        <button className="btn btn-primary btn-small" type="submit">Guardar</button>
      </form>
      {msg ? <p role="status">{msg}</p> : null}
      <h3>Código de prestador por ARS</h3>
      <p><small>Lo asigna cada ARS. Déjalo vacío si no aplica.</small></p>
      <ul>
        {ars.map((a) => (
          <li key={a.id}>{a.name}: <input defaultValue={a.providerCode ?? ""} placeholder="pendiente de configurar" onBlur={(e) => e.target.value !== (a.providerCode ?? "") && api.setProviderCode(a.id, e.target.value).then(() => setMsg(`Código de ${a.name} guardado.`), (x) => setMsg(errText(x)))} /></li>
        ))}
      </ul>
    </section>
  );
}

type Tab = { key: string; label: string; ownerOnly?: boolean; render: (api: FactApi, entity: Entity, isOwner: boolean) => ReactNode };
/** Phases add tabs here. */
const TABS: Tab[] = [
  { key: "encuentros", label: "Encuentros", render: (api) => <Encuentros api={api} /> },
  { key: "cxc", label: "Cuentas por cobrar", render: (api, _e, o) => <Cxc api={api} isOwner={o} /> },
  { key: "comprobantes", label: "Comprobantes", render: (api, _e, o) => <Comprobantes api={api} isOwner={o} /> },
  { key: "reclamaciones", label: "Reclamaciones ARS", render: (api, _e, o) => <Reclamaciones api={api} isOwner={o} /> },
  { key: "dashboard", label: "Dashboard", render: (api) => <Dashboard api={api} /> },
  { key: "catalogo", label: "Catálogo", render: (api, _e, o) => <Catalogo api={api} isOwner={o} /> },
  { key: "tarifarios", label: "Tarifarios", render: (api, _e, o) => <Tarifarios api={api} isOwner={o} /> },
];

/** Page view for owner or staff. */
export function FacturacionView({ kind }: { kind: FactKind }) {
  // One API client per portal kind, so child effects can depend on "api" without re-running every render.
  const api = useMemo(() => factApi(kind), [kind]);
  const [st, setSt] = useState<{ activated: boolean; isOwner: boolean; entity?: Entity } | null>(null);
  const [tab, setTab] = useState("encuentros");
  const [msg, setMsg] = useState("");
  useEffect(() => { api.entity().then(setSt, (e) => setMsg(errText(e))); }, [api]);
  if (msg && !st) return <p role="alert">{msg}</p>;
  if (!st) return <p aria-busy="true">Cargando…</p>;
  if (!st.activated || !st.entity) {
    if (!st.isOwner) return <p>La facturación no está activada. Pide al profesional o administrador que la active.</p>;
    return (
      <section>
        <h2>Activar facturación</h2>
        <p>Se creará tu entidad de facturación con los datos de tu perfil y se migrarán tus encuentros desde la fecha de corte configurada (por defecto 1 de enero de 2026). Tus récords clínicos no cambian.</p>
        <button type="button" className="btn btn-secondary btn-small" onClick={() => api.activate().then((r) => setSt({ activated: true, isOwner: true, entity: r.entity }), (e) => setMsg(errText(e)))}>Activar facturación</button>
        {msg ? <p role="alert">{msg}</p> : null}
      </section>
    );
  }
  const tabs = [...TABS.filter((t) => !t.ownerOnly || st.isOwner), ...(st.isOwner ? [{ key: "entidad", label: "Entidad", render: () => <EntidadForm api={api} entity={st.entity!} onSaved={(e) => setSt({ ...st, entity: e })} /> }] : [])];
  const cur = tabs.find((t) => t.key === tab) ?? tabs[0]!;
  return (
    <div>
      <h1>Facturación — {st.entity.name}</h1>
      <nav className="fact-tabs" role="tablist">
        {tabs.map((t) => <button type="button" className="btn btn-secondary btn-small" key={t.key} role="tab" aria-selected={t.key === cur.key} onClick={() => setTab(t.key)}>{t.label}</button>)}
      </nav>
      {cur.render(api, st.entity, st.isOwner)}
    </div>
  );
}

/** /facturacion (owner session). */
export function FacturacionPage() {
  if (!isOwnerSession()) return <div className="page"><p>Inicia sesión como médico, farmacia o laboratorio para usar la facturación.</p></div>;
  return <div className="page"><FacturacionView kind="owner" /></div>;
}
