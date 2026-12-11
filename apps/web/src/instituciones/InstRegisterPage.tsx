/**
 * Institution registration.
 */
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { LEGAL_VERSION } from "../utils/legal";
import { INST_TERMS_VERSION } from "../legal/instituciones";
import { errMsg, instApi } from "./api";

const FIELDS: [string, string, string?][] = [
  ["name", "Nombre de la institución"], ["rnc", "RNC (9 u 11 dígitos)"], ["healthPermit", "Número de habilitación o permiso sanitario"],
  ["address", "Dirección"], ["city", "Ciudad"], ["phone", "Teléfono", "tel"], ["email", "Correo", "email"],
  ["responsibleName", "Nombre del responsable"], ["password", "Contraseña", "password"],
];

/** Registration form. */
export function InstRegisterPage() {
  const [f, setF] = useState<Record<string, string>>({ kind: "clinica" });
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  if (done)
    return (
      <div className="card"><h1>Solicitud recibida</h1><p>Revisaremos los datos de su institución y le escribiremos al correo indicado. Mientras tanto puede <Link to="/instituciones/ingresar">entrar</Link> para ver el estado.</p></div>
    );
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr("");
    if (!terms || !privacy) return setErr("Debe aceptar los Términos para Instituciones y la Política de Privacidad.");
    setBusy(true);
    try {
      await instApi.register({ ...f, acceptTerms: true, termsVersion: INST_TERMS_VERSION, acceptPrivacy: true, privacyVersion: LEGAL_VERSION });
      setDone(true);
    } catch (x) {
      setErr(errMsg(x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="card" onSubmit={submit} aria-label="Registro de institución">
      <h1>Registrar clínica u hospital</h1>
      <label>Tipo
        <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
          <option value="clinica">Clínica</option><option value="hospital">Hospital</option>
        </select>
      </label>
      {FIELDS.map(([k, l, type]) => (
        <label key={k}>{l}<input required type={type ?? "text"} value={f[k] ?? ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
      ))}
      <label className="checkbox"><input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} /> He leído y acepto los{" "}
        <Link to="/terminos-instituciones" target="_blank">Términos y Acuerdo de Tratamiento de Datos para Instituciones</Link> (versión {INST_TERMS_VERSION})</label>
      <label className="checkbox"><input type="checkbox" checked={privacy} onChange={(e) => setPrivacy(e.target.checked)} /> He leído la{" "}
        <Link to="/privacidad" target="_blank">Política de Privacidad</Link></label>
      {err ? <p role="alert" className="error">{err}</p> : null}
      <button type="submit" className="btn btn-primary" disabled={busy}>Enviar solicitud</button>
    </form>
  );
}
