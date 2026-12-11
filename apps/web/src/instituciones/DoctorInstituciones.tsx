/**
 * Doctor's institutions: search, request, accept.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AFF_STATUS, errMsg, instApi, instPath, scheduleText, type Affiliation } from "./api";
import { institucionesEnabled } from "./flag";
import { DoctorAgendaAccess, DoctorClaimAuth } from "./DoctorInstOps";
import { billingEnabled } from "../facturacion/flag";

type Row = Affiliation & { agendaAccess?: string; institution: { id: string; name: string; kind: string; city: string } };
/** Área del médico: invitaciones recibidas, solicitar afiliación a una institución verificada, terminar. */
export function DoctorInstituciones() {
  const [rows, setRows] = useState<Row[]>([]);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ id: string; name: string; city: string }[]>([]);
  const [msg, setMsg] = useState("");
  const load = () => instApi.doctorAffiliations().then((r) => setRows(r.affiliations)).catch(() => undefined);
  useEffect(() => { if (institucionesEnabled()) load(); }, []);
  if (!institucionesEnabled()) return null;
  const run = (p: Promise<unknown>, ok: string) => p.then(() => { setMsg(ok); load(); }).catch((e) => setMsg(errMsg(e)));
  return (
    <section className="card" aria-label="Instituciones" data-testid="doctor-instituciones">
      <h2>Clínicas y hospitales</h2>
      {msg ? <p role="status">{msg}</p> : null}
      <form onSubmit={(e) => { e.preventDefault(); instApi.doctorSearch(q).then((r) => setFound(r.institutions)).catch((x) => setMsg(errMsg(x))); }}>
        <input aria-label="Buscar institución" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn" type="submit">Buscar</button>
      </form>
      {found.length ? <ul>{found.map((i) => <li key={i.id}>{i.name} <span className="muted">· {i.city}</span> <button className="btn btn-small" type="button" onClick={() => run(instApi.doctorRequest(i.id), "Solicitud enviada.")}>Solicitar afiliación</button></li>)}</ul> : null}
      {rows.length ? (
        <ul>
          {rows.map((a) => (
            <li key={a.id}>
              <Link to={instPath(a.institution.id)}>{a.institution.name}</Link> — {AFF_STATUS[a.status] ?? a.status}
              {scheduleText(a) ? <span className="muted"> · {scheduleText(a)}</span> : null}
              {a.status === "pendiente_medico" ? <> <button className="btn btn-small" onClick={() => run(instApi.doctorAct(a.id, "aceptar"), "Afiliación aceptada.")}>Aceptar</button> <button className="btn btn-small" onClick={() => run(instApi.doctorAct(a.id, "rechazar"), "Invitación rechazada.")}>Rechazar</button></> : null}
              {["pendiente_medico", "pendiente_institucion", "activa"].includes(a.status) ? <> <button className="btn btn-small" onClick={() => window.confirm("¿Terminar esta afiliación?") && run(instApi.doctorAct(a.id, "terminar"), "Afiliación terminada.")}>Terminar</button></> : null}
              {a.status === "activa" ? <><DoctorAgendaAccess affId={a.id} value={a.agendaAccess ?? "none"} onDone={(m) => { setMsg(m); load(); }} />{billingEnabled() ? <DoctorClaimAuth institutionId={a.institution.id} /> : null}</> : null}
            </li>
          ))}
        </ul>
      ) : <p className="muted">No tiene afiliaciones con instituciones.</p>}
    </section>
  );
}
