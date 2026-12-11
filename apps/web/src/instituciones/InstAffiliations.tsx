/**
 * Institution's affiliated doctors.
 */
import { useEffect, useState } from "react";
import { AFF_STATUS, DAY_NAMES, errMsg, instApi, scheduleText, type Affiliation, type InstDoctorCard } from "./api";

type Row = Affiliation & { doctor: InstDoctorCard | null };
type Sel = { sites: { id: string; name: string }[]; departments: { id: string; name: string }[] };

/** Panel de la institución: buscar médico (nombre o exequátur), invitar con detalles, responder solicitudes, editar y terminar. */
export function InstAffiliations({ kind }: { kind: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [sel, setSel] = useState<Sel>({ sites: [], departments: [] });
  const [q, setQ] = useState("");
  const [byEx, setByEx] = useState(false);
  const [found, setFound] = useState<InstDoctorCard[]>([]);
  const [pick, setPick] = useState<InstDoctorCard | null>(null);
  const [form, setForm] = useState({ siteId: "", departmentId: "", days: [] as number[], startTime: "", endTime: "", office: "" });
  const [msg, setMsg] = useState("");
  const load = () => instApi.affiliations().then((r) => setRows(r.affiliations)).catch((e) => setMsg(errMsg(e)));
  useEffect(() => {
    load();
    instApi.profile().then((r) => setSel({ sites: (r.institution.sites ?? []).filter((s: { active?: boolean }) => s.active !== false), departments: r.institution.departments ?? [] })).catch(() => undefined);
  }, []);
  const run = (p: Promise<unknown>, ok: string) => p.then(() => { setMsg(ok); load(); }).catch((e) => setMsg(errMsg(e)));
  const search = async (e: React.FormEvent) => {
    e.preventDefault();
    try { setFound((await instApi.searchDoctors(byEx ? { exequatur: q } : { nombre: q })).doctors); } catch (x) { setMsg(errMsg(x)); }
  };
  const invite = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pick) return;
    const b: Record<string, unknown> = { doctorId: pick.id, days: form.days };
    if (form.siteId) b.siteId = form.siteId;
    if (form.departmentId) b.departmentId = form.departmentId;
    if (form.startTime && form.endTime) { b.startTime = form.startTime; b.endTime = form.endTime; }
    if (form.office.trim()) b.office = form.office.trim();
    run(instApi.invite(b), "Invitación enviada. El médico debe aceptarla.").then(() => setPick(null));
  };
  const toggleDay = (d: number) => setForm((f) => ({ ...f, days: f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d].sort() }));
  return (
    <section className="card" aria-label="Médicos afiliados">
      <h2>Médicos</h2>
      {msg ? <p role="status">{msg}</p> : null}
      <form onSubmit={search} aria-label="Buscar médico">
        <label><input type="checkbox" checked={byEx} onChange={(e) => setByEx(e.target.checked)} /> Buscar por exequátur</label>
        <input aria-label={byEx ? "Exequátur" : "Nombre del médico"} value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn" type="submit">Buscar</button>
      </form>
      {found.length ? <ul>{found.map((d) => <li key={d.id}>{d.name} <span className="muted">· {d.specialtyName}</span> <button className="btn btn-small" type="button" onClick={() => setPick(d)}>Invitar</button></li>)}</ul> : null}
      {pick ? (
        <form onSubmit={invite} aria-label="Invitar médico">
          <p>Invitar a <strong>{pick.name}</strong></p>
          {sel.sites.length ? <label>Sede <select value={form.siteId} onChange={(e) => setForm({ ...form, siteId: e.target.value })}><option value="">—</option>{sel.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label> : null}
          {kind === "hospital" && sel.departments.length ? <label>Departamento <select value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })}><option value="">—</option>{sel.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label> : null}
          <fieldset><legend>Días</legend>{DAY_NAMES.map((n, i) => <label key={n}><input type="checkbox" checked={form.days.includes(i)} onChange={() => toggleDay(i)} /> {n}</label>)}</fieldset>
          <label>Entrada <input type="time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} /></label>
          <label>Salida <input type="time" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} /></label>
          <label>Consultorio <input value={form.office} maxLength={60} onChange={(e) => setForm({ ...form, office: e.target.value })} /></label>
          <button className="btn btn-primary" type="submit">Enviar invitación</button>
        </form>
      ) : null}
      <table>
        <thead><tr><th>Médico</th><th>Estado</th><th>Horario</th><th /></tr></thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              <td>{a.doctor?.name ?? a.doctorId}</td>
              <td>{AFF_STATUS[a.status] ?? a.status}</td>
              <td>{scheduleText(a)}{a.office ? ` · Consultorio ${a.office}` : ""}</td>
              <td>
                {a.status === "pendiente_institucion" ? <><button className="btn btn-small" onClick={() => run(instApi.instAct(a.id, "aceptar"), "Afiliación aceptada.")}>Aceptar</button> <button className="btn btn-small" onClick={() => run(instApi.instAct(a.id, "rechazar"), "Solicitud rechazada.")}>Rechazar</button></> : null}
                {["pendiente_medico", "pendiente_institucion", "activa"].includes(a.status) ? <button className="btn btn-small" onClick={() => window.confirm("¿Terminar esta afiliación?") && run(instApi.instAct(a.id, "terminar"), "Afiliación terminada.")}>Terminar</button> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
