/** Auxiliares B4 — documents to sign (owner & signer), preparation (auxiliar), facility signers, admin verification. */
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { formatDr, isOwnerSession } from "./api";
import { errorText, teamApi } from "./staffApi";
import { getSessionRole } from "../auth/accountSession";
import { EMPTY_MED, MedicationsFieldset } from "../components/MedicationsFieldset";
import type { PrescriptionMedication } from "../utils/emr";
import { adminSignApi, signApi, STATUS_LABEL, summary, type SignContext, type SignDoc, type Signer } from "./signApi";

/** Re-authentication modal shared by the views. */
function Reauth({ staff, onOk, onCancel, text = "Para anular, confirma tu contraseña.", label = "Confirmar identidad" }: { staff: boolean; onOk: (pw: string, code?: string) => Promise<void>; onCancel: () => void; text?: string; label?: string }) {
  const [pw, setPw] = useState("");
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  return (
    <div role="dialog" aria-modal="true" aria-label={label}>
      <form onSubmit={(e) => { e.preventDefault(); onOk(pw, code || undefined).catch((x) => setErr(errorText(x))); }}>
        <p>{text}</p>
        {err ? <p role="alert">{err}</p> : null}
        <label>Contraseña <input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required /></label>
        {staff ? <label> Código de verificación (si lo tienes activado) <input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} /></label> : null}
        <p><button className="btn btn-primary btn-small" type="submit">Confirmar</button> <button className="btn btn-secondary btn-small" type="button" onClick={onCancel}>Cancelar</button></p>
      </form>
    </div>
  );
}

/** Signing inbox: select one or many "Por firmar" documents, sign with a single re-authentication. */
export function FirmasView({ kind }: { kind: "owner" | "staff" }) {
  const api = useMemo(() => signApi(kind), [kind]);
  const [docs, setDocs] = useState<SignDoc[]>([]);
  const [me, setMe] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [ask, setAsk] = useState<null | (() => Promise<unknown>)>(null);
  const [signing, setSigning] = useState<string[] | null>(null);
  const [voiding, setVoiding] = useState<{ id: string; reason: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => void api.list().then((r) => { setDocs(r.items); setMe(r.mySignerRef); }, (e) => setMsg(errorText(e)));
  useEffect(load, [api]);
  const toSign = docs.filter((d) => d.status === "pendiente_firma" && (kind === "owner" || d.assignedSigner === me));
  async function run(fn: () => Promise<unknown>, ok: (r: unknown) => string) {
    setMsg(null);
    try {
      setMsg(ok(await fn()));
      setSel(new Set());
      load();
    } catch (e) {
      if ((e as { status?: number }).status === 401) setAsk(() => fn);
      else setMsg(errorText(e));
    }
  }
  const signed = (r: unknown) => {
    const res = (r as { results: { ok: boolean }[] }).results;
    const ok = res.filter((x) => x.ok).length;
    return ok === res.length ? `Firmaste ${ok} documento(s).` : `Firmaste ${ok} de ${res.length}. Revisa los que quedaron pendientes.`;
  };
  return (
    <div>
      {msg ? <p role="status">{msg}</p> : null}
      <h3>Por firmar ({toSign.length})</h3>
      {toSign.length ? (
        <>
          <table><thead><tr><th><input type="checkbox" aria-label="Seleccionar todos" checked={sel.size === toSign.length} onChange={(e) => setSel(new Set(e.target.checked ? toSign.map((d) => d.id) : []))} /></th><th>Documento</th><th>Paciente</th><th>Contenido</th><th>Enviado</th><th /></tr></thead>
            <tbody>{toSign.map((d) => (
              <tr key={d.id}>
                <td><input type="checkbox" aria-label="Seleccionar" checked={sel.has(d.id)} onChange={() => { const n = new Set(sel); if (n.has(d.id)) n.delete(d.id); else n.add(d.id); setSel(n); }} /></td>
                <td>{d.docTypeName ?? d.docType}</td><td>{d.patientName ?? "—"}</td><td>{summary(d)}</td><td>{d.submittedAt ? formatDr(d.submittedAt) : ""}</td>
                <td><button className="btn btn-secondary btn-small" type="button" onClick={() => run(() => api.giveBack(d.id), () => "Documento devuelto a borrador.")}>Devolver</button></td>
              </tr>))}
            </tbody></table>
          <p><button className="btn btn-secondary btn-small" type="button" disabled={!sel.size} onClick={() => setSigning([...sel])}>Firmar seleccionados ({sel.size})</button></p>
          <p><small>Al firmar confirmas que revisaste cada documento. Tu firma queda registrada con tu credencial y la fecha.</small></p>
        </>
      ) : <p>No tienes documentos por firmar.</p>}
      <h3>Firmados</h3>
      <ul>{docs.filter((d) => d.status === "firmado").map((d) => (
        <li key={d.id}>{d.docTypeName ?? d.docType} · {d.patientName ?? "—"} · {d.signedAt ? formatDr(d.signedAt) : ""}
          {" "}<button className="btn btn-secondary btn-small" type="button" onClick={() => setVoiding({ id: d.id, reason: "" })}>Anular</button></li>))}
      </ul>
      {voiding ? (
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); const v = voiding; setVoiding(null); void run(() => api.void(v.id, v.reason), () => "Firma anulada. El documento volvió a borrador."); }}>
          <label>Motivo de la anulación <input value={voiding.reason} minLength={3} maxLength={500} required onChange={(e) => setVoiding({ ...voiding, reason: e.target.value })} /></label>
          <p><small>El despacho de una receta o el procesamiento de una orden no se pueden anular.</small></p>
          <button className="btn btn-primary btn-small" type="submit">Anular firma</button> <button className="btn btn-secondary btn-small" type="button" onClick={() => setVoiding(null)}>Cancelar</button>
        </form>
      ) : null}
      {signing ? <Reauth staff={false} label="Confirma tu contraseña para firmar" text="Confirma tu contraseña para firmar. Se pide cada vez que firmas." onCancel={() => setSigning(null)} onOk={async (pw) => { const r = await api.sign(signing, pw); setSigning(null); setMsg(signed(r)); setSel(new Set()); load(); }} /> : null}
      {ask ? <Reauth staff={kind === "staff"} onCancel={() => setAsk(null)} onOk={async (pw, code) => { await api.reauth(pw, code); const fn = ask; setAsk(null); await run(fn, (r) => (r && typeof r === "object" && "results" in r ? signed(r) : "Listo.")); }} /> : null}
    </div>
  );
}

/** Auxiliar: prepare drafts and send them to a signer. Never signs. */
export function PrepararView() {
  const api = useMemo(() => signApi("staff"), []);
  const [ctx, setCtx] = useState<SignContext | null>(null);
  const [docs, setDocs] = useState<SignDoc[]>([]);
  const [patients, setPatients] = useState<{ id: string; name: string; cedula: string }[]>([]);
  const [entries, setEntries] = useState<{ id: string; title: string }[]>([]);
  const [f, setF] = useState({ docType: "", patientId: "", entryId: "", items: "", diagnosis: "", reason: "", body: "", resultsUrl: "", accessCode: "", signer: "" });
  // Receta lines carry the full prescription schema (dose, frequency, …), exactly like the doctor's form.
  const [meds, setMeds] = useState<PrescriptionMedication[]>([{ ...EMPTY_MED }]);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => {
    void api.context().then(setCtx, (e) => setMsg(errorText(e)));
    void api.list().then((r) => setDocs(r.items.filter((d) => d.status === "borrador" || d.status === "pendiente_firma")), () => null);
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- "load" only uses "api" (already a dependency) and state setters
  useEffect(() => { load(); void api.patients().then((r) => setPatients(r.items), () => null); }, [api]);
  const fulfil = f.docType === "dispensacion" || f.docType === "cumplimiento_laboratorio";
  useEffect(() => { if (fulfil && f.patientId) void api.openEntries(f.patientId).then((r) => setEntries(r.items), () => setEntries([])); }, [fulfil, f.patientId, api]);
  if (!ctx) return <div aria-busy="true" />;
  if (!ctx.signatureRequired) return <p>Tu supervisor desactivó la preparación de documentos para firma.</p>;
  if (!ctx.canPrepare) return <p>No tienes permiso para preparar documentos. Puedes solicitarlo en "Mis permisos".</p>;
  const lines = f.items.split("\n").map((s) => s.trim()).filter(Boolean);
  const content = () => {
    if (f.docType === "receta") return { diagnosis: f.diagnosis, body: f.body, medications: meds };
    if (f.docType === "orden_laboratorio") return { reason: f.reason, body: f.body, tests: lines.map((name) => ({ name })) };
    if (f.docType === "dispensacion") return { entryId: f.entryId };
    return { entryId: f.entryId, resultsUrl: f.resultsUrl, accessCode: f.accessCode, note: f.body };
  };
  async function save(e: FormEvent, send: boolean) {
    e.preventDefault();
    setMsg(null);
    try {
      const d = await api.create({ docType: f.docType, patientId: f.patientId, content: content(), assignedSigner: f.signer || null });
      if (send) await api.submit(d.id, f.signer || null);
      setMsg(send ? "Documento enviado a firma." : "Borrador guardado.");
      setF({ ...f, items: "", diagnosis: "", reason: "", body: "", entryId: "", resultsUrl: "", accessCode: "" });
      setMeds([{ ...EMPTY_MED }]);
      load();
    } catch (x) {
      setMsg(errorText(x));
    }
  }
  const act = (fn: () => Promise<unknown>, ok: string) => fn().then(() => { setMsg(ok); load(); }, (x) => setMsg(errorText(x)));
  return (
    <div>
      {msg ? <p role="status">{msg}</p> : null}
      <form onSubmit={(e) => save(e, true)}>
        <h3>Preparar documento</h3>
        <label>Tipo <select value={f.docType} required onChange={(e) => setF({ ...f, docType: e.target.value })}><option value="">Elige…</option>{ctx.types.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}</select></label>
        <label> Paciente <select value={f.patientId} required onChange={(e) => setF({ ...f, patientId: e.target.value })}><option value="">Elige…</option>{patients.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.cedula})</option>)}</select></label>
        <p><small>Solo aparecen pacientes que tu supervisor ya consultó.</small></p>
        {f.docType === "receta" ? <><label>Diagnóstico <input value={f.diagnosis} maxLength={300} onChange={(e) => setF({ ...f, diagnosis: e.target.value })} /></label><MedicationsFieldset meds={meds} onChange={setMeds} /></> : null}
        {f.docType === "orden_laboratorio" ? <><label>Motivo clínico <input value={f.reason} required maxLength={300} onChange={(e) => setF({ ...f, reason: e.target.value })} /></label><label> Pruebas (una por línea) <textarea value={f.items} required onChange={(e) => setF({ ...f, items: e.target.value })} /></label></> : null}
        {fulfil ? <label>{f.docType === "dispensacion" ? "Receta" : "Orden"} <select value={f.entryId} required onChange={(e) => setF({ ...f, entryId: e.target.value })}><option value="">Elige…</option>{entries.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</select></label> : null}
        {f.docType === "cumplimiento_laboratorio" ? <><label> Enlace de resultados <input type="url" value={f.resultsUrl} onChange={(e) => setF({ ...f, resultsUrl: e.target.value })} /></label><label> Código de acceso <input value={f.accessCode} maxLength={40} onChange={(e) => setF({ ...f, accessCode: e.target.value })} /></label></> : null}
        {f.docType && !fulfil ? <label> Indicaciones <textarea value={f.body} maxLength={2000} onChange={(e) => setF({ ...f, body: e.target.value })} /></label> : null}
        {ctx.signers.length > 1 ? <label> Firmante <select value={f.signer} onChange={(e) => setF({ ...f, signer: e.target.value })}><option value="">Automático</option>{ctx.signers.map((s) => <option key={s.ref} value={s.ref}>{s.name}</option>)}</select></label> : null}
        <p><button className="btn btn-primary btn-small" type="submit">Enviar a firma</button> <button className="btn btn-secondary btn-small" type="button" onClick={(e) => save(e as unknown as FormEvent, false)}>Guardar borrador</button></p>
      </form>
      <h3>Mis documentos</h3>
      <ul>{docs.map((d) => (
        <li key={d.id}>{d.docTypeName ?? d.docType} · {d.patientName ?? "—"} · {STATUS_LABEL[d.status]}
          {d.status === "borrador" ? <> <button className="btn btn-secondary btn-small" type="button" onClick={() => act(() => api.submit(d.id), "Documento enviado a firma.")}>Enviar a firma</button> <button className="btn btn-secondary btn-small" type="button" onClick={() => act(() => api.discard(d.id), "Documento descartado.")}>Descartar</button></> : null}
        </li>))}
      </ul>
    </div>
  );
}

/** Pharmacy / laboratory owner: register the professionals who sign (verified by DoctoresRD). */
function FirmantesView({ team }: { team: { id: string; name: string }[] }) {
  const api = useMemo(() => signApi("owner"), []);
  const [items, setItems] = useState<Signer[]>([]);
  const [f, setF] = useState({ who: "", displayName: "", credentialLabel: "Exequátur", credentialNumber: "" });
  const [ask, setAsk] = useState<null | (() => Promise<unknown>)>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => void api.signers().then((r) => setItems(r.items), (e) => setMsg(errorText(e)));
  useEffect(load, [api]);
  async function run(fn: () => Promise<unknown>, ok: string) {
    try { await fn(); setMsg(ok); load(); } catch (e) { if ((e as { status?: number }).status === 401) setAsk(() => fn); else setMsg(errorText(e)); }
  }
  const STATUS: Record<string, string> = { pendiente_verificacion: "En verificación por DoctoresRD", verificado: "Verificado", rechazado: "No verificado", inactivo: "Inactivo" };
  return (
    <div>
      {msg ? <p role="status">{msg}</p> : null}
      <h3>Firmantes</h3>
      <ul>{items.map((s) => <li key={s.id}>{s.displayName} · {s.credentialLabel} {s.credentialNumber} · {STATUS[s.status] ?? s.status}{s.status !== "inactivo" ? <> <button className="btn btn-secondary btn-small" type="button" onClick={() => run(() => api.deactivateSigner(s.id), "Firmante desactivado.")}>Desactivar</button></> : null}</li>)}</ul>
      <form onSubmit={(e) => { e.preventDefault(); void run(() => api.addSigner(f.who === "owner" ? { owner: true, displayName: f.displayName, credentialLabel: f.credentialLabel, credentialNumber: f.credentialNumber } : { membershipId: f.who, credentialLabel: f.credentialLabel, credentialNumber: f.credentialNumber }), "Firmante agregado. DoctoresRD verificará la credencial."); }}>
        <label>Persona <select value={f.who} required onChange={(e) => setF({ ...f, who: e.target.value })}><option value="">Elige…</option><option value="owner">Yo (propietario profesional)</option>{team.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
        {f.who === "owner" ? <label> Nombre <input value={f.displayName} required maxLength={120} onChange={(e) => setF({ ...f, displayName: e.target.value })} /></label> : null}
        <label> Credencial <input value={f.credentialLabel} required maxLength={60} onChange={(e) => setF({ ...f, credentialLabel: e.target.value })} /></label>
        <label> Número <input value={f.credentialNumber} required maxLength={40} onChange={(e) => setF({ ...f, credentialNumber: e.target.value })} /></label>
        <button className="btn btn-primary btn-small" type="submit">Agregar firmante</button>
      </form>
      {ask ? <Reauth staff={false} onCancel={() => setAsk(null)} onOk={async (pw) => { await api.reauth(pw); const fn = ask; setAsk(null); await run(fn, "Listo."); }} /> : null}
    </div>
  );
}

/** Admin: verify facility signers' credentials. */
export function AdminFirmantesView() {
  const [items, setItems] = useState<Signer[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => void adminSignApi.list().then((r) => setItems(r.items), (e) => setMsg(errorText(e)));
  useEffect(load, []);
  const act = (id: string, d: "verify" | "reject") => adminSignApi.review(id, d).then(() => { setMsg(d === "verify" ? "Firmante verificado." : "Firmante rechazado."); load(); }, (e) => setMsg(errorText(e)));
  return (
    <div>
      <h2>Firmantes por verificar</h2>
      {msg ? <p role="status">{msg}</p> : null}
      {items.length ? <ul>{items.map((s) => <li key={s.id}>{s.ownerName ?? "—"} · {s.displayName} · {s.credentialLabel} {s.credentialNumber} <button className="btn btn-secondary btn-small" type="button" onClick={() => act(s.id, "verify")}>Verificar</button> <button className="btn btn-secondary btn-small" type="button" onClick={() => act(s.id, "reject")}>Rechazar</button></li>)}</ul> : <p>No hay firmantes por verificar.</p>}
    </div>
  );
}

/** Document signing: prepare, sign (always re-asks the password), history. */
export function FirmasPage() {
  if (!isOwnerSession()) return <div className="page"><p>Inicia sesión como médico, farmacia o laboratorio para firmar documentos.</p></div>;
  return (
    <div className="page">
      <h1>Documentos por firmar</h1>
      <FirmasView kind="owner" />
      {getSessionRole() !== "doctor" ? <FacilitySigners /> : null}
    </div>
  );
}

/** Pharmacy/laboratory signers. */
function FacilitySigners() {
  const [team, setTeam] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => void teamApi.list().then((r) => setTeam(r.items.filter((m) => m.status === "activo").map((m) => ({ id: m.membershipId, name: m.name }))), () => null), []);
  return <FirmantesView team={team} />;
}
