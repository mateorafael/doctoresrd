/** Auxiliares B3 — "Matriz de poderes": bulk grant/revoke, templates, expiry, history, access requests. */
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { formatDr, isOwnerSession, ownerToken } from "./api";
import { errorText } from "./staffApi";
import { ApprovalsPanel } from "./ApprovalsPanel";
import { downloadCsv, needsReauth, permApi, RISK_LABEL, toggleChange, type AccessReq, type Change, type HistItem, type Matrix } from "./permApi";

const PENDING_MSG = "Enviado al profesional. En espera de aprobación (vence en 72 horas); no se aplica hasta que lo apruebe.";
const REASON: Record<string, string> = { manual: "Revocado", expired: "Vencido", replaced: "Modificado" };

/** Permission matrix for owner or staff. */
export function PermisosView({ kind }: { kind: "owner" | "staff" }) {
  const api = useMemo(() => permApi(kind), [kind]);
  const [mx, setMx] = useState<Matrix | null>(null);
  const [reqs, setReqs] = useState<AccessReq[]>([]);
  const [changes, setChanges] = useState<Change[]>([]);
  const [expiry, setExpiry] = useState("");
  const [withApproval, setWithApproval] = useState(false);
  const [hist, setHist] = useState<{ id: string; items: HistItem[] } | null>(null);
  const [ask, setAsk] = useState<null | (() => Promise<unknown>)>(null);
  const [pw, setPw] = useState("");
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => {
    void api.matrix().then(setMx, (e) => setMsg(errorText(e)));
    void api.requests().then((r) => setReqs(r.items), () => null);
  };
  useEffect(load, [api]);
  const def = (k: string) => mx?.permissions.find((p) => p.key === k);
  const expIso = expiry ? new Date(`${expiry}T23:59:59-04:00`).toISOString() : null; // fin del día, hora de RD
  /** Run an action; if the server asks for re-authentication, open the modal and retry after it. */
  async function run(fn: () => Promise<unknown>, ok: string, sensitive = false) {
    setMsg(null);
    if (sensitive) return setAsk(() => fn);
    try {
      const r = (await fn()) as { pending?: boolean } | undefined;
      setMsg(r?.pending ? PENDING_MSG : ok);
      setChanges([]);
      load();
    } catch (e) {
      if ((e as { status?: number }).status === 401) setAsk(() => fn);
      else setMsg(errorText(e));
    }
  }
  async function confirm(e: FormEvent) {
    e.preventDefault();
    const fn = ask!;
    try {
      await api.reauth(pw, code || undefined);
      setPw("");
      setCode("");
      setAsk(null);
      const r = (await fn()) as { pending?: boolean } | undefined;
      setMsg(r?.pending ? PENDING_MSG : "Cambios guardados.");
      setChanges([]);
      load();
    } catch (x) {
      setMsg(errorText(x));
    }
  }
  if (!mx) return <div aria-busy="true">{msg}</div>;
  const isPending = (id: string, k: string) => changes.find((c) => c.membershipId === id && c.permission === k);
  const withModes = changes.map((c) => (withApproval && c.op === "grant" && def(c.permission)?.risk === "critico" ? { ...c, mode: "con_aprobacion" as const } : c));
  const sensitiveBatch = changes.some((c) => c.op === "grant" && needsReauth(def(c.permission)));
  return (
    <div>
      {msg ? <p role="status">{msg}</p> : null}
      <p>Marca o desmarca casillas y luego pulsa «Guardar cambios». Los permisos sensibles y críticos piden confirmar tu contraseña.</p>
      <p>
        <label>Vencimiento para los permisos nuevos (opcional): <input type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} /></label>{" "}
        <button className="btn btn-secondary btn-small" type="button" disabled={!changes.length} onClick={() => void run(() => api.bulk(withModes), "Cambios guardados.", sensitiveBatch)}>Guardar cambios ({changes.length})</button>{" "}
        <label><input type="checkbox" checked={withApproval} onChange={(e) => setWithApproval(e.target.checked)} /> Otorgar los permisos críticos «con aprobación del profesional»</label>{" "}
        <button className="btn btn-secondary btn-small" type="button" disabled={!changes.length} onClick={() => setChanges([])}>Descartar</button>{" "}
        <button className="btn btn-secondary btn-small" type="button" onClick={() => void downloadCsv(api.csvUrl, "matriz-de-poderes.csv", kind === "owner" ? ownerToken() : null).catch((e) => setMsg(errorText(e)))}>Descargar CSV</button>
      </p>
      <div style={{ overflowX: "auto" }} role="region" aria-label="Matriz de poderes" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th scope="col">Auxiliar</th>
              <th scope="col">Plantilla</th>
              {mx.permissions.map((p) => <th scope="col" key={p.key} title={p.description}>{p.name}<br /><small>{RISK_LABEL[p.risk]}</small></th>)}
              <th scope="col">Historial</th>
            </tr>
          </thead>
          <tbody>
            {mx.rows.filter((r) => r.status !== "revocado").map((r) => (
              <tr key={r.membershipId}>
                <th scope="row">{`${r.title} ${r.name}`.trim()}{r.status === "invitado" ? " (invitado)" : ""}</th>
                <td>
                  <select aria-label={`Plantilla de ${r.name}`} value="" disabled={r.self} onChange={(e) => e.target.value && void run(() => api.template(r.membershipId, e.target.value), "Plantilla aplicada.")}>
                    <option value="">{mx.templates.find((t) => t.key === r.template)?.name ?? "—"}</option>
                    {mx.templates.filter((t) => t.permissions.length).map((t) => <option key={t.key} value={t.key}>Aplicar: {t.name}</option>)}
                  </select>
                </td>
                {mx.permissions.map((p) => {
                  const c = r.cells[p.key];
                  const pend = isPending(r.membershipId, p.key);
                  const on = pend ? pend.op === "grant" : Boolean(c && c.state !== "pendiente");
                  return (
                    <td key={p.key}>
                      <input type="checkbox" aria-label={`${p.name} — ${r.name}`} checked={on} disabled={r.self || (kind === "staff" && p.ownerOnlyGrant)} onChange={() => setChanges(toggleChange(changes, r, p.key, expIso))} />
                      {c?.state === "con_vencimiento" && c.expiresAt ? <small> vence {formatDr(c.expiresAt)}</small> : null}
                      {c?.state === "pendiente" ? <small> solicitado</small> : null}
                      {c?.mode === "con_aprobacion" ? <small> con aprobación</small> : null}
                      {pend ? <small> *</small> : null}
                    </td>
                  );
                })}
                <td><button className="btn btn-secondary btn-small" type="button" onClick={() => void api.history(r.membershipId).then((h) => setHist({ id: r.membershipId, items: h.items }), (e) => setMsg(errorText(e)))}>Ver</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hist ? (
        <section>
          <h2>Historial de permisos</h2>
          <button className="btn btn-secondary btn-small" type="button" onClick={() => setHist(null)}>Cerrar</button>
          <ul>
            {hist.items.map((h) => (
              <li key={h.id}>{h.permissionName}: otorgado {formatDr(h.grantedAt)}{h.expiresAt ? `, vence ${formatDr(h.expiresAt)}` : ""}{h.revokedAt ? ` — ${REASON[h.revokedReason ?? "manual"] ?? "Revocado"} ${formatDr(h.revokedAt)}` : " — vigente"}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <section>
        <h2>Solicitudes de acceso</h2>
        {reqs.length ? (
          <ul>
            {reqs.map((x) => (
              <li key={x.id}>
                <strong>{x.name}</strong> solicita «{x.permissionName}» ({formatDr(x.createdAt)}): {x.reason}{" "}
                <button className="btn btn-secondary btn-small" type="button" onClick={() => void run(() => api.resolve(x.id, "approve", expIso), "Solicitud aprobada.", x.risk !== "normal")}>Aprobar</button>{" "}
                <button className="btn btn-secondary btn-small" type="button" onClick={() => void run(() => api.resolve(x.id, "reject"), "Solicitud rechazada.")}>Rechazar</button>
              </li>
            ))}
          </ul>
        ) : <p>No hay solicitudes pendientes.</p>}
      </section>
      {ask ? (
        <div role="dialog" aria-modal="true" aria-label="Confirmar contraseña">
          <form onSubmit={confirm}>
            <h2>Confirma tu identidad</h2>
            <p>Este cambio incluye permisos sensibles o críticos. Escribe tu contraseña para continuar (válido por 5 minutos).</p>
            <label>Contraseña <input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required /></label>
            {kind === "staff" ? <label> Código de verificación (si lo tienes activado) <input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} /></label> : null}
            <p><button className="btn btn-primary btn-small" type="submit">Confirmar</button> <button className="btn btn-secondary btn-small" type="button" onClick={() => setAsk(null)}>Cancelar</button></p>
          </form>
        </div>
      ) : null}
    </div>
  );
}

/** Permissions page. */
export function PermisosPage() {
  if (!isOwnerSession()) return <div className="page"><p>Inicia sesión como médico, farmacia o laboratorio para gestionar los permisos de tu equipo.</p></div>;
  return (
    <div className="page">
      <h1>Matriz de poderes</h1>
      <ApprovalsPanel kind="owner" />
      <PermisosView kind="owner" />
    </div>
  );
}
