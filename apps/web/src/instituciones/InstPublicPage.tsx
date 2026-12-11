/**
 * Public institution page.
 */
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { doctorPath } from "../seo/site";
import { useSeo } from "../seo/useSeo";
import { InstPublicExtras } from "./InstExtras";
import { groupDoctors, hoursLines, instApi, instPath, KIND_LABEL, mapUrl, SERVICE_LABEL, type PublicInstitution } from "./api";

/** Page content. */
export function InstPublicView({ inst }: { inst: PublicInstitution }) {
  const hours = hoursLines(inst.hours);
  return (
    <article className="card" data-testid="inst-public">
      <h1>{inst.name}</h1>
      <p className="muted">{KIND_LABEL[inst.kind] ?? inst.kind} · {inst.address}, {inst.city} · {inst.phone}</p>
      {inst.description ? <p>{inst.description}</p> : null}
      {inst.photos.length ? <div className="inst-photos">{inst.photos.map((u) => <img key={u} src={u} alt={`Foto de ${inst.name}`} loading="lazy" referrerPolicy="no-referrer" style={{ maxWidth: 240, marginRight: 8 }} />)}</div> : null}
      {hours.length ? <><h2>Horario</h2><ul>{hours.map((h) => <li key={h}>{h}</li>)}</ul></> : null}
      {inst.services.length ? <><h2>Servicios</h2><ul>{inst.services.map((s) => <li key={s}>{SERVICE_LABEL[s] ?? s}</li>)}</ul></> : null}
      {inst.insurers.length ? <><h2>ARS aceptadas</h2><p>{inst.insurers.join(" · ")}</p></> : null}
      {inst.sites.length ? (
        <><h2>Sedes</h2><ul>{inst.sites.map((s) => <li key={s.id}>{s.name} — {s.address}, {s.city}{s.phone ? ` · ${s.phone}` : ""}{s.lat != null && s.lng != null ? <> · <a href={mapUrl(s.lat, s.lng)} target="_blank" rel="noopener noreferrer">Ver en mapa</a></> : null}</li>)}</ul></>
      ) : null}
      {inst.doctors.length ? (
        <>
          <h2>Médicos</h2>
          {groupDoctors(inst.kind, inst.doctors).map((top) => (
            <div key={top.title || "all"}>
              {top.title ? <h3>{top.title}</h3> : null}
              {top.groups.map((g) => (
                <details key={g.title}>
                  <summary>{g.title} ({g.doctors.length})</summary>
                  <ul>{g.doctors.map((d) => <li key={d.id}><Link to={doctorPath(d)}>{d.name}</Link></li>)}</ul>
                </details>
              ))}
            </div>
          ))}
        </>
      ) : null}
    </article>
  );
}

/** Loads the institution. */
export function InstPublicPage() {
  const { id = "" } = useParams();
  const [inst, setInst] = useState<PublicInstitution | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => { instApi.publicInstitution(id).then((r) => setInst(r.institution)).catch(() => setMissing(true)); }, [id]);
  useSeo(inst ? { title: `${inst.name} en ${inst.city} | DoctoresRD`, description: `${KIND_LABEL[inst.kind] ?? ""} ${inst.name}: sedes, horario, servicios, ARS aceptadas y médicos.`.trim(), canonical: instPath(inst.id) } : null);
  if (missing) return <div className="card"><h1>Institución no encontrada</h1></div>;
  if (!inst) return <div className="card" aria-busy="true">Cargando…</div>;
  return <><InstPublicView inst={inst} /><InstPublicExtras id={inst.id} /></>;
}
