/**
 * Institution operations: shared agenda, panel and billing.
 */
import { useEffect, useState } from "react";
import { BOOKING_STATUS, errMsg, instApi, money, type InstBillingRow, type InstBooking, type InstPanel } from "./api";

/** Date and time in Spanish. */
const fmt = (iso: string) => new Date(iso).toLocaleString("es-DO", { dateStyle: "medium", timeStyle: "short" });

/** Agenda central: citas de médicos que la comparten con la institución. Sin datos clínicos. */
export function InstAgendaView({ rows, onCancel }: { rows: InstBooking[]; onCancel?: (b: InstBooking) => void }) {
  if (!rows.length) return <p className="muted">No hay citas en el rango, o ningún médico ha compartido su agenda.</p>;
  return (
    <table className="table" data-testid="inst-agenda">
      <thead><tr><th>Fecha</th><th>Médico</th><th>Paciente</th><th>Teléfono</th><th>Estado</th><th /></tr></thead>
      <tbody>{rows.map((b) => (
        <tr key={b.id}><td>{fmt(b.start)}</td><td>{b.doctorName}</td><td>{b.patientName}</td><td>{b.phone}</td><td>{BOOKING_STATUS[b.status] ?? b.status}</td>
          <td>{b.canManage && onCancel ? <button className="btn btn-small" type="button" onClick={() => onCancel(b)}>Cancelar</button> : null}</td></tr>
      ))}</tbody>
    </table>
  );
}
/** Shared agenda of affiliated doctors. */
export function InstAgenda() {
  const [rows, setRows] = useState<InstBooking[]>([]);
  const [msg, setMsg] = useState("");
  const load = () => instApi.agenda().then((r) => setRows(r.bookings)).catch((e) => setMsg(errMsg(e)));
  useEffect(() => { load(); }, []);
  const cancel = (b: InstBooking) => {
    const reason = window.prompt("Motivo para el paciente (opcional)") ?? undefined;
    if (!window.confirm(`¿Cancelar la cita de ${b.patientName}?`)) return;
    instApi.cancelBooking(b.id, reason).then(() => { setMsg("Cita cancelada. Se notificó al paciente y al médico."); load(); }).catch((e) => setMsg(errMsg(e)));
  };
  return <section className="card" aria-label="Agenda"><h2>Agenda</h2>{msg ? <p role="status">{msg}</p> : null}<InstAgendaView rows={rows} onCancel={cancel} /></section>;
}

/** Panel counters. */
export function InstPanelView({ p }: { p: InstPanel }) {
  const items: [string, number][] = [["Médicos activos", p.medicosActivos], ["Afiliaciones pendientes", p.afiliacionesPendientes], ["Usuarios activos", p.usuariosActivos], ["Médicos con agenda compartida", p.medicosConAgendaCompartida], ["Citas próximos 7 días", p.citasProximos7Dias]];
  return <ul className="stats" data-testid="inst-panel">{items.map(([k, v]) => <li key={k}><strong>{v}</strong> {k}</li>)}</ul>;
}
/** Loads the panel counters. */
export function InstPanelCard() {
  const [p, setP] = useState<InstPanel | null>(null);
  useEffect(() => { instApi.panel().then(setP).catch(() => undefined); }, []);
  return p ? <section className="card" aria-label="Panel"><h2>Panel</h2><InstPanelView p={p} /></section> : null;
}

/** Facturación de la institución: montos, estados y glosas. Reclamaciones solo si el médico le autorizó. */
export function InstBillingView({ rows, onClaim }: { rows: InstBillingRow[]; onClaim?: (r: InstBillingRow) => void }) {
  if (!rows.length) return <p className="muted">No hay encuentros vinculados a la institución.</p>;
  return (
    <table className="table" data-testid="inst-billing">
      <thead><tr><th>#</th><th>Fecha</th><th>Estado</th><th>ARS</th><th>Tarifa</th><th>Cubre ARS</th><th>Paciente paga</th><th>Glosas</th><th /></tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.id}><td>{r.number}</td><td>{new Date(r.serviceDate).toLocaleDateString("es-DO")}</td><td>{r.status}</td><td>{r.arsId ?? "—"}</td>
          <td>{money(r.totals.tarifaCents)}</td><td>{money(r.totals.cubreArsCents)}</td><td>{money(r.totals.pacientePagaCents)}</td>
          <td>{r.glosas.length ? r.glosas.map((g, i) => <span key={i}>{money(g.amountCents)} ({g.status}) </span>) : "—"}</td>
          <td>{r.canClaim && onClaim ? <button className="btn btn-small" type="button" onClick={() => onClaim(r)}>Reclamación ARS</button> : null}</td></tr>
      ))}</tbody>
    </table>
  );
}
/** Institution billing (claims for authorized doctors). */
export function InstBilling({ owner }: { owner: boolean }) {
  const [rows, setRows] = useState<InstBillingRow[]>([]);
  const [msg, setMsg] = useState("");
  const [off, setOff] = useState(false);
  const load = () => instApi.billingEncounters().then((r) => setRows(r.encounters)).catch((e) => ((e as { status?: number })?.status === 404 ? setOff(true) : setMsg(errMsg(e))));
  useEffect(() => { load(); }, []);
  const claim = async (r: InstBillingRow) => {
    try {
      const c = await instApi.claim(r.id);
      const id = c.claims[0]?.id ?? (window.confirm("¿Generar la reclamación a la ARS para este encuentro?") ? (await instApi.createClaim(r.id)).claim.id : null);
      if (!id) return;
      const res = await fetch(instApi.claimPdfUrl(id), { credentials: "include", headers: { "x-drd-csrf": "1" } });
      if (!res.ok) throw new Error("No autorizado o no disponible.");
      window.open(URL.createObjectURL(await res.blob()), "_blank", "noopener");
    } catch (e) { setMsg(errMsg(e)); }
  };
  if (off) return null;
  return (
    <section className="card" aria-label="Facturación"><h2>Facturación</h2>
      {owner ? <button className="btn btn-small" type="button" onClick={() => instApi.billingActivate().then(() => setMsg("Facturación de la institución activa.")).catch((e) => setMsg(errMsg(e)))}>Activar facturación de la institución</button> : null}
      {msg ? <p role="status">{msg}</p> : null}
      <p className="muted">Por privacidad, aquí no se muestran diagnósticos ni datos clínicos. Las reclamaciones ARS solo están disponibles para el personal que cada médico autorice.</p>
      <InstBillingView rows={rows} onClaim={claim} />
    </section>
  );
}
