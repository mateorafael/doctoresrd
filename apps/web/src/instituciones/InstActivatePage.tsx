/**
 * Institution user activates an invitation.
 */
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { errMsg, instApi } from "./api";

/** Activación de invitación: el token viaja en el fragmento (#), nunca llega a registros del servidor web. */
export function InstActivatePage() {
  const token = typeof window !== "undefined" ? window.location.hash.replace(/^#/, "") : "";
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [state, setState] = useState<"form" | "ok">("form");
  const [err, setErr] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr("");
    if (pw !== pw2) return setErr("Las contraseñas no coinciden.");
    try { await instApi.activate(token, pw); setState("ok"); if (typeof window !== "undefined") window.history.replaceState(null, "", window.location.pathname); } catch (x) { setErr(errMsg(x)); }
  };
  if (state === "ok") return <div className="card"><h1>Cuenta activada</h1><p><Link to="/instituciones/ingresar">Entrar</Link></p></div>;
  return (
    <form className="card" onSubmit={submit} aria-label="Activar cuenta de institución">
      <h1>Activar su acceso</h1>
      <label>Contraseña (mínimo 12 caracteres)<input type="password" required minLength={12} value={pw} onChange={(e) => setPw(e.target.value)} /></label>
      <label>Repita la contraseña<input type="password" required value={pw2} onChange={(e) => setPw2(e.target.value)} /></label>
      {err ? <p role="alert" className="error">{err}</p> : null}
      <button type="submit" className="btn btn-primary">Activar</button>
    </form>
  );
}
