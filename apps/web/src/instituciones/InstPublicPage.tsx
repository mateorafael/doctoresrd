import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { doctorPath } from "../seo/site";
import { instApi, type PublicInstitution } from "./api";

const KIND: Record<string, string> = { hospital: "Hospital", clinica: "Clínica", centro: "Centro médico" };
export function InstPublicPage() {
  const { id = "" } = useParams();
  const [inst, setInst] = useState<PublicInstitution | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => { instApi.publicInstitution(id).then((r) => setInst(r.institution)).catch(() => setMissing(true)); }, [id]);
  if (missing) return <div className="card"><h1>Institución no encontrada</h1></div>;
  if (!inst) return <div className="card" aria-busy="true">Cargando…</div>;
  return (
    <div className="card">
      <h1>{inst.name}</h1>
      <p className="muted">{KIND[inst.kind] ?? inst.kind} · {inst.city}</p>
      {inst.sites.length ? (<><h2>Sedes</h2><ul>{inst.sites.map((s) => <li key={s.id}>{s.name} — {s.address}, {s.city}</li>)}</ul></>) : null}
      {inst.departments.length ? (<><h2>Departamentos</h2><ul>{inst.departments.map((d) => <li key={d.id}>{d.name}</li>)}</ul></>) : null}
      {inst.doctors.length ? (<><h2>Médicos</h2><ul>{inst.doctors.map((d) => <li key={d.id}><Link to={doctorPath(d)}>{d.name}</Link> <span className="muted">· {d.specialtyName}</span></li>)}</ul></>) : null}
    </div>
  );
}
