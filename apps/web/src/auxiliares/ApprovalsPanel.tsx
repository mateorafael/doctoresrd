/** Auxiliares B6 — approval queue: professionals approve (with password) or reject; auxiliares see their requests. */
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { formatDr } from "./api";
import { errorText } from "./staffApi";
import { ACTION_STATUS, approvalsApi, myActionRequests, type ActionReq } from "./permApi";

export function ApprovalsPanel({ kind }: { kind: "owner" | "staff" }) {
  const api = useMemo(() => approvalsApi(kind), [kind]);
  const [items, setItems] = useState<ActionReq[] | null>(null);
  const [ask, setAsk] = useState<ActionReq | null>(null);
  const [pw, setPw] = useState("");
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => void api.list().then((r) => setItems(r.items), () => setItems(null));
  useEffect(load, [api]);
  async function approve(r: ActionReq) {
    setMsg(null);
    try {
      await api.approve(r);
      setMsg("Aprobada y ejecutada.");
      load();
    } catch (e) {
      if ((e as { status?: number }).status === 401) setAsk(r);
      else { setMsg(errorText(e)); load(); }
    }
  }
  async function confirm(e: FormEvent) {
    e.preventDefault();
    try {
      await api.reauth(pw, code || undefined);
      setPw(""); setCode("");
      const r = ask!;
      setAsk(null);
      await approve(r);
    } catch (x) {
      setMsg(errorText(x));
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
            {r.mine ? <small>Es tu solicitud: debe aprobarla otro profesional.</small> : (
              <>
                <button type="button" onClick={() => void approve(r)}>Aprobar</button>{" "}
                <button type="button" onClick={() => void api.reject(r).then(() => { setMsg("Rechazada."); load(); }, (e) => setMsg(errorText(e)))}>Rechazar</button>
              </>
            )}
          </li>
        ))}
      </ul>
      {ask ? (
        <form onSubmit={confirm} aria-label="Confirma tu contraseña">
          <p>Para aprobar, confirma tu contraseña.</p>
          <label>Contraseña <input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required /></label>
          {kind === "staff" ? <label> Código de verificación (si lo tienes activado) <input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} /></label> : null}
          <p><button type="submit">Confirmar y aprobar</button> <button type="button" onClick={() => setAsk(null)}>Cancelar</button></p>
        </form>
      ) : null}
    </section>
  );
}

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
