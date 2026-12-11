/** Auxiliares B6 — approval queue: professionals approve (with password) or reject; auxiliares see their requests. */
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { formatDr } from "./api";
import { errorText } from "./staffApi";
import { ACTION_STATUS, approvalsApi, myActionRequests, type ActionReq } from "./permApi";

/** Pending action approvals (owner approves, staff sees theirs). */
export function ApprovalsPanel({ kind }: { kind: "owner" | "staff" }) {
  const api = useMemo(() => approvalsApi(kind), [kind]);
  const [items, setItems] = useState<ActionReq[] | null>(null);
  const [ask, setAsk] = useState<ActionReq | null>(null);
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => void api.list().then((r) => setItems(r.items), () => setItems(null));
  useEffect(load, [api]);
  // Approving always asks for the password right then; it is sent with the approval and never stored.
  async function confirm(e: FormEvent) {
    e.preventDefault();
    const r = ask!;
    setMsg(null);
    try {
      await api.approve(r, pw);
      setPw("");
      setAsk(null);
      setMsg("Aprobada y ejecutada.");
      load();
    } catch (x) {
      setPw("");
      setMsg(errorText(x));
      if ((x as { status?: number }).status !== 401) { setAsk(null); load(); }
    }
  }
  if (!items || (!items.length && !msg)) return null;
  return (
    <section aria-label="Acciones en espera de tu aprobación">
      <h3>Acciones en espera de tu aprobación</h3>
      {msg ? <p role="status">{msg}</p> : null}
      <ul>
        {items.map((r) => (
          <li key={r.id}>
            <strong>{r.requester}</strong>: {r.label} — vence {formatDr(r.expiresAt)}
            <ul>{r.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
            {r.status !== "pendiente" ? <small>{ACTION_STATUS[r.status]}</small> : r.mine ? <small>Es tu solicitud: debe aprobarla otro profesional.</small> : (
              <>
                <button className="btn btn-secondary btn-small" type="button" onClick={() => { setPw(""); setAsk(r); }}>Aprobar</button>{" "}
                <button className="btn btn-secondary btn-small" type="button" onClick={() => void api.reject(r).then(() => { setMsg("Rechazada."); load(); }, (e) => setMsg(errorText(e)))}>Rechazar</button>
              </>
            )}
          </li>
        ))}
      </ul>
      {ask ? (
        <form onSubmit={confirm} aria-label="Confirma tu contraseña">
          <p>Confirma tu contraseña para aprobar.</p>
          <label>Contraseña <input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required /></label>
          <p><button className="btn btn-primary btn-small" type="submit">Confirmar y aprobar</button> <button className="btn btn-secondary btn-small" type="button" onClick={() => setAsk(null)}>Cancelar</button></p>
        </form>
      ) : null}
    </section>
  );
}

/** Staff member's own action requests. */
export function MyActionRequests() {
  const [items, setItems] = useState<ActionReq[]>([]);
  useEffect(() => void myActionRequests().then((r) => setItems(r.items), () => null), []);
  if (!items.length) return null;
  return (
    <section aria-label="Mis solicitudes de aprobación">
      <h3>Mis solicitudes de aprobación</h3>
      <ul>{items.map((r) => <li key={r.id}>{r.label} — {ACTION_STATUS[r.status] ?? r.status} ({formatDr(r.createdAt)})</li>)}</ul>
    </section>
  );
}
