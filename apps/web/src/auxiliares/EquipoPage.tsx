/** Auxiliares B2 — owner's team page: invite, resend, revoke, sessions, 2FA requirement. */
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { formatDr, isOwnerSession } from "./api";
import { errorText, photoSrc, readFileAsDataUrl, teamApi, type SessionItem, type TeamMember } from "./staffApi";
import { getSessionRole } from "../auth/accountSession";

const STATUS: Record<TeamMember["status"], string> = { invitado: "Invitado", activo: "Activo", revocado: "Revocado" };
const EMPTY = { title: "Lic.", firstNames: "", lastNames: "", cedula: "", email: "", profession: "", otherProfession: "" };

export function EquipoPage() {
  const [items, setItems] = useState<TeamMember[]>([]);
  const [opts, setOpts] = useState<{ titles: string[]; professions: string[] }>({ titles: [], professions: [] });
  const [form, setForm] = useState(EMPTY);
  const [photo, setPhoto] = useState<string | null>(null);
  const [settings, setSettings] = useState<{ requireTotp: boolean; ownerIsProfessional: boolean | null } | null>(null);
  const [sessions, setSessions] = useState<Record<string, SessionItem[]>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => {
    void teamApi.list().then((r) => setItems(r.items), (e) => setMsg(errorText(e)));
    void teamApi.settings().then(setSettings, () => null);
  };
  useEffect(() => {
    if (!isOwnerSession()) return;
    load();
    void teamApi.options().then(setOpts, () => null);
  }, []);
  if (!isOwnerSession()) return <div className="page"><p>Inicia sesión como médico, farmacia o laboratorio para gestionar tu equipo.</p></div>;
  const isFacility = getSessionRole() !== "doctor";
  async function submit(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    const profession = form.profession === "otro" ? form.otherProfession : form.profession;
    try {
      const r = await teamApi.invite({ title: form.title, firstNames: form.firstNames, lastNames: form.lastNames, cedula: form.cedula, email: form.email, profession: profession || undefined, photo });
      setMsg(r.message);
      setForm(EMPTY);
      setPhoto(null);
      load();
    } catch (x) {
      setMsg(errorText(x));
    }
  }
  const act = (p: Promise<unknown>, ok: string) => p.then(() => { setMsg(ok); load(); }, (x) => setMsg(errorText(x)));
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  return (
    <div className="page">
      <h1>Mi equipo de auxiliares</h1>
      <p><Link to="../permisos" relative="path">Matriz de poderes (permisos del equipo)</Link></p>
      <p><Link to="../firmas" relative="path">Documentos por firmar y firmantes</Link></p>
      {msg ? <p role="status">{msg}</p> : null}
      {settings ? (
        <section className="card">
          <h2>Seguridad del equipo</h2>
          <label><input type="checkbox" checked={settings.requireTotp} onChange={(e) => act(teamApi.saveSettings({ ...settings, requireTotp: e.target.checked }), "Guardado.")} /> Exigir verificación en dos pasos a mis auxiliares</label>
          {isFacility ? (
            <p>
              <label>¿El propietario de la cuenta es también profesional de la salud?{" "}
                <select value={settings.ownerIsProfessional === null ? "" : String(settings.ownerIsProfessional)} onChange={(e) => act(teamApi.saveSettings({ requireTotp: settings.requireTotp, ownerIsProfessional: e.target.value === "" ? null : e.target.value === "true" }), "Guardado.")}>
                  <option value="">Sin indicar</option>
                  <option value="true">Sí</option>
                  <option value="false">No</option>
                </select>
              </label>
              <br /><small>Esto no habilita firmar: los firmantes de la entidad se registran y verifican aparte.</small>
            </p>
          ) : null}
        </section>
      ) : null}
      <section className="card">
        <h2>Invitar auxiliar</h2>
        <form onSubmit={submit}>
          <label>Título <select value={form.title} onChange={set("title")}>{opts.titles.map((t) => <option key={t} value={t}>{t}</option>)}</select></label>{" "}
          <label>Nombres <input value={form.firstNames} onChange={set("firstNames")} required maxLength={80} /></label>{" "}
          <label>Apellidos <input value={form.lastNames} onChange={set("lastNames")} required maxLength={80} /></label>{" "}
          <label>Cédula <input value={form.cedula} onChange={set("cedula")} required inputMode="numeric" autoComplete="off" /></label>{" "}
          <label>Correo <input type="email" value={form.email} onChange={set("email")} required /></label>{" "}
          <label>Profesión o cargo <select value={form.profession} onChange={set("profession")}><option value="">—</option>{opts.professions.map((p) => <option key={p} value={p}>{p}</option>)}<option value="otro">Otro</option></select></label>{" "}
          {form.profession === "otro" ? <input aria-label="Otra profesión" value={form.otherProfession} onChange={set("otherProfession")} maxLength={60} /> : null}
          <label>Plantilla de permisos <select disabled value="sin_permisos"><option value="sin_permisos">Sin permisos</option></select></label>{" "}
          <label>Foto <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => e.target.files?.[0] && readFileAsDataUrl(e.target.files[0]).then(setPhoto, (x) => setMsg(errorText(x)))} /></label>{" "}
          <button type="submit">Enviar invitación</button>
        </form>
      </section>
      <section className="card">
        <h2>Auxiliares</h2>
        {items.length === 0 ? <p>Aún no tienes auxiliares.</p> : null}
        <ul>
          {items.map((m) => (
            <li key={m.membershipId}>
              {photoSrc(m.photoUrl) ? <img src={photoSrc(m.photoUrl)!} alt="" width={32} height={32} style={{ borderRadius: "50%" }} /> : null} {m.title} {m.name} · {m.profession ?? "—"} · {m.cedula} · {m.email} · <strong>{STATUS[m.status]}</strong>
              {m.lastAccessAt ? ` · último acceso ${formatDr(m.lastAccessAt)}` : ""}
              {m.totpEnabled ? " · 2FA activa" : ""}{" "}
              {m.status === "invitado" ? <button onClick={() => act(teamApi.resend(m.membershipId), "Invitación reenviada.")}>Reenviar</button> : null}{" "}
              {m.status !== "revocado" ? <button onClick={() => window.confirm(`¿Revocar el acceso de ${m.name}? Se cerrarán sus sesiones de inmediato.`) && act(teamApi.revoke(m.membershipId), "Acceso revocado.")}>Revocar</button> : null}{" "}
              {m.status === "activo" ? <button onClick={() => teamApi.sessions(m.membershipId).then((r) => setSessions({ ...sessions, [m.membershipId]: r.items }))}>Sesiones</button> : null}
              {sessions[m.membershipId] ? (
                <ul>{sessions[m.membershipId].map((s) => <li key={s.id}>{formatDr(s.createdAt)} → {formatDr(s.lastSeenAt)} {s.revokedAt ? "(cerrada)" : "(activa)"}</li>)}</ul>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
