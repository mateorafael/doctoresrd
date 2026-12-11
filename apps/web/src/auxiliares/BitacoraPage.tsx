/**
 * Auxiliares audit log (bitácora) with filters and CSV export.
 */
import { useEffect, useState, type FormEvent } from "react";
import { saveBlob } from "../api/emr";
import { downloadAuditCsv, fetchAudit, formatDr, isOwnerSession, type AuditFilters, type AuditPage } from "./api";

/** Supervisor view of the audit log (own chain only). Behind VITE_AUXILIARES_ENABLED. */
export function BitacoraPage() {
  const [draft, setDraft] = useState<AuditFilters>({});
  const [filters, setFilters] = useState<AuditFilters>({ page: 1 });
  const [data, setData] = useState<AuditPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!isOwnerSession()) return;
    setError(null);
    fetchAudit(filters).then(setData, (e: Error) => setError(e.message));
  }, [filters]);
  if (!isOwnerSession()) return <div className="page"><p>Inicia sesión como médico, farmacia o laboratorio para ver la bitácora.</p></div>;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setFilters({ ...draft, page: 1 });
  };
  const exportCsv = async () => {
    try {
      const { blob, fileName } = await downloadAuditCsv(filters);
      saveBlob(blob, fileName ?? "bitacora.csv");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const page = filters.page ?? 1;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const field = (k: keyof AuditFilters, label: string, type = "text") => (
    <label>
      {label}
      <input type={type} value={String(draft[k] ?? "")} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} />
    </label>
  );
  return (
    <div className="page">
      <h1>Bitácora</h1>
      <p>Registro inalterable de las acciones en tu cuenta. Horas en hora de República Dominicana.</p>
      <form onSubmit={submit} className="filters">
        {field("action", "Acción")}
        {field("patientId", "Paciente (ID)")}
        {field("from", "Desde", "date")}
        {field("to", "Hasta", "date")}
        <button className="btn btn-primary btn-small" type="submit">Filtrar</button>
        <button className="btn btn-secondary btn-small" type="button" onClick={exportCsv}>Exportar CSV</button>
      </form>
      {error ? <p role="alert">{error}</p> : null}
      {data ? (
        <>
          <table>
            <thead>
              <tr><th>Fecha</th><th>Quién</th><th>Acción</th><th>Objeto</th><th>Paciente</th></tr>
            </thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={r.id}>
                  <td>{formatDr(r.createdAt)}</td><td>{r.actor}</td><td>{r.action}</td><td>{r.object ?? ""}</td><td>{r.patientId ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.items.length === 0 ? <p>Sin eventos.</p> : null}
          <p>
            <button className="btn btn-secondary btn-small" type="button" disabled={page <= 1} onClick={() => setFilters({ ...filters, page: page - 1 })}>Anterior</button>{" "}
            Página {page} de {pages}{" "}
            <button className="btn btn-secondary btn-small" type="button" disabled={page >= pages} onClick={() => setFilters({ ...filters, page: page + 1 })}>Siguiente</button>
          </p>
        </>
      ) : null}
    </div>
  );
}
