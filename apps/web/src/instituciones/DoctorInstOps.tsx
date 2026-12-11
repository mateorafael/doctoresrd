/**
 * Doctor side of an affiliation: claim authorization and operations.
 */
import { useCallback, useEffect, useState } from "react";
import { LegalDoc } from "../components/LegalDoc";
import { AGENDA_ACCESS_LABEL, errMsg, instApi, ROLE_LABEL, type DoctorClaimAuth } from "./api";

/** Médico: qué puede hacer la recepción con su agenda en esta institución. */
export function DoctorAgendaAccess({ affId, value, onDone }: { affId: string; value: string; onDone: (m: string) => void }) {
  return (
    <label> Agenda: <select value={value} onChange={(e) => instApi.doctorAgendaAccess(affId, e.target.value).then(() => onDone("Acceso a la agenda actualizado.")).catch((e2) => onDone(errMsg(e2)))}>
      {Object.entries(AGENDA_ACCESS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </select></label>
  );
}

/** Authorization text and grant/revoke actions. */
export function DoctorClaimAuthView({ d, onGrant, onRevoke }: { d: DoctorClaimAuth; onGrant?: (userId: string) => void; onRevoke?: (grantId: string | "todas") => void }) {
  const granted = new Map(d.grants.map((g) => [g.instUserId, g.id]));
  const [sel, setSel] = useState("");
  const [ok, setOk] = useState(false);
  const options = d.staff.filter((s) => s.selectable && !granted.has(s.id));
  return (
    <div data-testid="doctor-claim-auth">
      <h4>Reclamaciones ARS por personal de la institución</h4>
      {d.grants.length ? (
        <ul>{d.staff.filter((s) => granted.has(s.id)).map((s) => <li key={s.id}>{s.name} ({ROLE_LABEL[s.role] ?? s.role}) <button className="btn btn-small" type="button" onClick={() => onRevoke?.(granted.get(s.id)!)}>Revocar</button></li>)}</ul>
      ) : <p className="muted">Nadie de esta institución puede ver sus reclamaciones con diagnósticos.</p>}
      {d.grants.length ? <button className="btn btn-small" type="button" onClick={() => onRevoke?.("todas")}>Revocar a toda la institución</button> : null}
      <details><summary>Autorizar a una persona (versión {d.authorization.version})</summary>
        {/* The text arrives as Markdown (its hash is what the doctor accepts), so render it instead of showing raw "**". */}
        <div className="legal-text" style={{ maxHeight: 320, overflow: "auto" }}><LegalDoc md={d.authorization.text} /></div>
        <label>Persona: <select value={sel} onChange={(e) => setSel(e.target.value)}><option value="">Seleccione…</option>{options.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <p className="muted">Solo aparece el personal de facturación que aceptó el Acuerdo de Confidencialidad.</p>
        <label><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> He leído y acepto esta autorización.</label>
        <button className="btn btn-small" type="button" disabled={!sel || !ok} onClick={() => onGrant?.(sel)}>Autorizar</button>
      </details>
    </div>
  );
}
/** Loads the doctor's claim authorization. */
export function DoctorClaimAuth({ institutionId }: { institutionId: string }) {
  const [d, setD] = useState<DoctorClaimAuth | null>(null);
  const [msg, setMsg] = useState("");
  const load = useCallback(() => instApi.doctorClaimAuth(institutionId).then(setD).catch(() => setD(null)), [institutionId]);
  useEffect(() => { void load(); }, [load]);
  if (!d) return null;
  const run = (p: Promise<unknown>, m: string) => p.then(() => { setMsg(m); load(); }).catch((e) => setMsg(errMsg(e)));
  return <>{msg ? <p role="status">{msg}</p> : null}<DoctorClaimAuthView d={d} onGrant={(u) => run(instApi.doctorGrant(institutionId, u, d.authorization), "Autorización registrada.")} onRevoke={(g) => window.confirm("¿Revocar? El acceso se corta de inmediato.") && run(instApi.doctorRevoke(institutionId, g), "Autorización revocada.")} /></>;
}
