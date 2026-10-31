import { InstAffiliations } from "./InstAffiliations";
import { InstProfileEditor } from "./InstProfileEditor";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { errMsg, hasPerm, instApi, type InstMe } from "./api";
import { InstLegalGate, InstUsers } from "./InstUsers";
import { InstAnnouncementsEditor } from "./InstExtras";
import { InstAgenda, InstBilling, InstPanelCard } from "./InstOperacion";

const STATUS: Record<string, string> = { pendiente: "En revisión: verificaremos sus datos y le avisaremos por correo.", aprobada: "Verificada", rechazada: "No verificada", suspendida: "Suspendida" };

export function InstLoginPage() {
  const [me, setMe] = useState<InstMe | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [legalOk, setLegalOk] = useState(false);
  useEffect(() => { instApi.me().then(setMe).catch(() => undefined); }, []);
  if (me)
    return (
      <div className="card">
        <h1>{me.institution.name}</h1>
        <p>Estado: {STATUS[me.institution.status] ?? me.institution.status}</p>
        {me.institution.status === "aprobada" && me.user.role !== "owner" && !legalOk ? <InstLegalGate onDone={() => setLegalOk(true)} /> : null}
        {me.institution.status === "aprobada" && (me.user.role === "owner" || legalOk) ? (
          <>
            {hasPerm(me, "inst.profile.edit") ? <InstProfileEditor /> : null}
            {hasPerm(me, "inst.profile.edit") ? <InstAnnouncementsEditor /> : null}
            {hasPerm(me, "inst.affiliations.manage") ? <InstAffiliations kind={me.institution.kind} /> : null}
            {hasPerm(me, "inst.staff.manage") ? <InstPanelCard /> : null}
            {hasPerm(me, "inst.agenda.view") ? <InstAgenda /> : null}
            {hasPerm(me, "inst.billing.view") ? <InstBilling owner={me.user.role === "owner"} /> : null}
            {me.user.role !== "staff" ? <InstUsers me={me} /> : null}
          </>
        ) : null}
        <button className="btn" onClick={() => instApi.logout().finally(() => setMe(null))}>Salir</button>
      </div>
    );
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr("");
    try { setMe(await instApi.login(email, password)); } catch (x) { setErr(errMsg(x)); }
  };
  return (
    <form className="card" onSubmit={submit} aria-label="Ingreso de institución">
      <h1>Entrar como clínica u hospital</h1>
      <label>Correo<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <label>Contraseña<input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      {err ? <p role="alert" className="error">{err}</p> : null}
      <button type="submit" className="btn btn-primary">Entrar</button>
      <p className="muted small">¿Aún no tiene cuenta? <Link to="/instituciones/registro">Registre su institución</Link></p>
    </form>
  );
}
