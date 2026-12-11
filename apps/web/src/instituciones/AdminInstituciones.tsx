/**
 * Admin review of institutions.
 */
import { useCallback, useEffect, useState } from "react";
import { getAdminToken } from "../auth/adminSession";
import { errMsg, instApi, type AdminInstitutionRow } from "./api";
import { AdminInstReviews } from "./InstExtras";

/** /admin/instituciones — cola de verificación (RNC, permiso sanitario, responsable). */
export function AdminInstituciones() {
  const token = getAdminToken();
  const [rows, setRows] = useState<AdminInstitutionRow[]>([]);
  const [err, setErr] = useState("");
  const load = useCallback(() => { if (token) instApi.adminList(token).then((r) => setRows(r.institutions)).catch((e) => setErr(errMsg(e))); }, [token]);
  useEffect(load, [load]);
  if (!token) return <p>Inicia sesión como administrador.</p>;
  const decide = async (id: string, ok: boolean) => {
    const reason = ok ? undefined : window.prompt("Motivo del rechazo (se envía por correo a la institución)") ?? undefined;
    try { await instApi.adminDecide(token, id, ok, reason); load(); } catch (e) { setErr(errMsg(e)); }
  };
  return (
    <section>
      <h2>Instituciones por verificar</h2>
      {err ? <p role="alert">{err}</p> : null}
      {rows.length === 0 ? <p className="muted">No hay solicitudes pendientes.</p> : null}
      <table><tbody>
        {rows.map((i) => (
          <tr key={i.id}>
            <td>{i.kind === "hospital" ? "Hospital" : "Clínica"}</td><td>{i.name}</td><td>RNC {i.rnc}</td><td>{i.healthPermit}</td><td>{i.city}</td><td>{i.responsibleName}</td><td>{i.email}</td>
            <td><button type="button" className="btn btn-primary btn-small" onClick={() => decide(i.id, true)}>Aprobar</button> <button type="button" className="btn btn-secondary btn-small" onClick={() => decide(i.id, false)}>Rechazar</button></td>
          </tr>
        ))}
      </tbody></table>
      <AdminInstReviews />
    </section>
  );
}
