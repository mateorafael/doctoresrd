/**
 * Institution users and legal acceptance.
 */
import { LegalDoc } from "../components/LegalDoc";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { errMsg, instApi, PERM_LABEL, ROLE_LABEL, TEMPLATE_LABEL, USER_STATUS, type InstLegalDoc, type InstMe, type InstUserRow } from "./api";

/** Documentos que administradores y auxiliares deben aceptar (texto literal, incl. Acuerdo de Confidencialidad). */
export function InstLegalGate({ onDone }: { onDone: () => void }) {
  const [docs, setDocs] = useState<InstLegalDoc[] | null>(null);
  const [msg, setMsg] = useState("");
  // Keep the latest onDone in a ref so the mount-only load below never goes stale (and never loops).
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const load = () => instApi.legal().then((r) => { setDocs(r.pending); if (!r.pending.length) onDoneRef.current(); }).catch((e) => setMsg(errMsg(e)));
  // Load once on mount; "load" only reads refs and state setters.
  useEffect(() => { void load(); }, []);
  return <InstLegalList docs={docs} msg={msg} onAccept={(d) => instApi.acceptLegal(d).then(load).catch((e) => setMsg(errMsg(e)))} />;
}
/** Legal documents to accept. */
export function InstLegalList({ docs, msg, onAccept }: { docs: InstLegalDoc[] | null; msg: string; onAccept: (d: InstLegalDoc) => void }) {
  if (!docs?.length) return msg ? <p role="alert" className="error">{msg}</p> : null;
  const d = docs[0];
  return (
    <section className="card" aria-label="Documentos por aceptar">
      <h2>{d.title}</h2>
      <p className="muted small">Versión {d.version}. Debe aceptarlo para usar la cuenta.</p>
      <div className="legal-text" style={{ maxHeight: 360, overflow: "auto" }}><LegalDoc md={d.text} /></div>
      {msg ? <p role="alert" className="error">{msg}</p> : null}
      <button className="btn btn-primary" onClick={() => onAccept(d)}>He leído y acepto</button>
    </section>
  );
}

/** Dueño: administradores y auxiliares. Administrador: solo auxiliares, con permisos que él tiene. */
export function InstUsers({ me }: { me: InstMe }) {
  const [users, setUsers] = useState<InstUserRow[]>([]);
  const [templates, setTemplates] = useState<Record<string, string[]>>({});
  const [msg, setMsg] = useState("");
  const load = () => instApi.users().then((r) => { setUsers(r.users); setTemplates(r.templates); }).catch((e) => setMsg(errMsg(e)));
  useEffect(() => { load(); }, []);
  return <InstUsersView me={me} users={users} templates={templates} msg={msg} setMsg={setMsg} reload={load} />;
}
/** Users table with invite, edit and revoke. */
export function InstUsersView({ me, users, templates, msg, setMsg, reload }: { me: InstMe; users: InstUserRow[]; templates: Record<string, string[]>; msg: string; setMsg: (s: string) => void; reload: () => void }) {
  const isOwner = me.user.role === "owner";
  const grantable = Object.keys(PERM_LABEL).filter((p) => isOwner || me.user.permissions.includes(p));
  const [f, setF] = useState({ name: "", email: "", role: "staff", template: "", perms: [] as string[], password: "" });
  const toggle = (p: string) => setF((x) => ({ ...x, perms: x.perms.includes(p) ? x.perms.filter((y) => y !== p) : [...x.perms, p] }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      if (f.role === "admin") await instApi.reauth(f.password);
      const b: Record<string, unknown> = { name: f.name, email: f.email, role: f.role };
      if (f.template) b.template = f.template; else b.permissions = f.perms;
      await instApi.inviteUser(b);
      setMsg("Invitación enviada por correo. Vence en 72 horas.");
      setF({ name: "", email: "", role: "staff", template: "", perms: [], password: "" });
      reload();
    } catch (x) { setMsg(errMsg(x)); }
  };
  const revoke = (u: InstUserRow) => { if (window.confirm(`¿Revocar el acceso de ${u.name}?`)) instApi.revokeUser(u.id).then(() => { setMsg("Acceso revocado."); reload(); }).catch((e) => setMsg(errMsg(e))); };
  return (
    <section className="card" aria-label="Usuarios de la institución">
      <h2>Usuarios</h2>
      <table className="table">
        <thead><tr><th>Nombre</th><th>Rol</th><th>Estado</th><th>Confidencialidad</th><th>Permisos</th><th /></tr></thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id}>
              <td>{u.name}<br /><span className="muted small">{u.email}</span></td>
              <td>{ROLE_LABEL[u.role] ?? u.role}</td>
              <td>{USER_STATUS[u.status] ?? u.status}</td>
              <td>{u.role === "owner" ? "—" : u.confidentialityAccepted ? "Aceptado" : "Sin aceptar"}</td>
              <td className="small">{u.role === "owner" ? "Todos" : u.permissions.map((p) => PERM_LABEL[p] ?? p).join("; ") || "Ninguno"}</td>
              <td>{u.role !== "owner" && u.id !== me.user.id && u.status !== "revocado" && (isOwner || u.role === "staff") ? <button className="btn btn-small" onClick={() => revoke(u)}>Revocar</button> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <form onSubmit={submit} aria-label="Invitar usuario">
        <h3>Invitar</h3>
        <label>Nombre<input required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>Correo<input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <label>Rol<select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
          <option value="staff">Profesional Auxiliar</option>
          {isOwner ? <option value="admin">Administrador</option> : null}
        </select></label>
        <label>Plantilla<select value={f.template} onChange={(e) => setF({ ...f, template: e.target.value })}>
          <option value="">Permisos a medida</option>
          {Object.keys(templates).filter((t) => templates[t].every((p) => grantable.includes(p))).map((t) => <option key={t} value={t}>{TEMPLATE_LABEL[t] ?? t}</option>)}
        </select></label>
        {!f.template ? <fieldset><legend>Permisos</legend>{grantable.map((p) => <label key={p} className="check"><input type="checkbox" checked={f.perms.includes(p)} onChange={() => toggle(p)} /> {PERM_LABEL[p]}</label>)}</fieldset> : null}
        {f.role === "admin" ? <label>Confirme su contraseña<input type="password" required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label> : null}
        <p className="muted small">La persona debe aceptar el Acuerdo de Confidencialidad antes de usar la cuenta. Ningún rol da acceso a historias clínicas.</p>
        {msg ? <p role="status">{msg}</p> : null}
        <button className="btn btn-primary" type="submit">Enviar invitación</button>
      </form>
    </section>
  );
}
