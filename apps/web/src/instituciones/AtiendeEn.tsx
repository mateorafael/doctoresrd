/**
 * "Atiende en" list of institutions on a doctor's profile.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { instApi, instPath, scheduleText, type AtiendeEn as Row } from "./api";
import { institucionesEnabled } from "./flag";

/** "Atiende en:" en el perfil público del médico. Sin flag o sin afiliaciones activas no renderiza nada. */
export function AtiendeEn({ doctorId }: { doctorId: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    if (!institucionesEnabled()) return;
    let off = false;
    instApi.atiendeEn(doctorId).then((r) => !off && setRows(r.atiendeEn)).catch(() => undefined);
    return () => { off = true; };
  }, [doctorId]);
  if (!rows.length) return null;
  return (
    <section className="card" aria-label="Atiende en" data-testid="atiende-en">
      <h2>Atiende en:</h2>
      <ul>
        {rows.map((r) => (
          <li key={r.institutionId + (r.site?.name ?? "")}>
            <Link to={instPath(r.institutionId)}>{r.name}</Link>
            {r.department ? ` — ${r.department}` : ""}
            {r.site ? <span className="muted"> · {r.site.name}, {r.site.address}, {r.site.city}</span> : <span className="muted"> · {r.city}</span>}
            {scheduleText(r) ? <span className="muted"> · {scheduleText(r)}</span> : null}
            {r.office ? <span className="muted"> · Consultorio {r.office}</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
