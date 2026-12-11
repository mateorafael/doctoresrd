/**
 * Inline calendar side panel: everything the doctor does with one half hour of the
 * calendar without leaving the dashboard — see / confirm / edit / move / cancel an
 * appointment, book a patient into a free slot, block or unblock time, and turn the
 * slot's availability on or off.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError } from "../api/client";
import { useI18n } from "../i18n/context";
import type { Booking, PracticeLocation, Slot } from "../types";
import type { AgendaCell } from "./ScheduleWeekGrid";
import { ModalPortal } from "./ModalPortal";
import { StatusMessage } from "./StatusMessage";
import { formatDate, formatDateTime, formatTime } from "../utils/formatTime";
import { drDateKey, toDrWallClock } from "../utils/drTime";
import { locationOptionLabel } from "../utils/locationLabels";
import { Link } from "react-router-dom";
import { formatCedulaTyping, isCompleteCedula } from "../utils/cedulaInput";
import { emrApi } from "../api/emr";

const ES = {
  title: "Agenda",
  close: "Cerrar",
  free: "Horario disponible",
  off: "Horario no disponible",
  blocked: "Horario bloqueado",
  booked: "Cita",
  patient: "Paciente",
  cedula: "Cédula",
  cedulaGuardian: "Cédula del tutor",
  cedulaAdd: "Sin cédula — agregarla",
  cedulaRequired: "Escribe la cédula completa (000-0000000-0).",
  cedulaKnown: "Paciente registrado: {name}",
  openBookedRecord: "Abrir expediente",
  phone: "Teléfono",
  email: "Correo",
  status: "Estado",
  location: "Consultorio",
  pending: "Pendiente",
  confirmed: "Confirmada",
  completed: "Atendida",
  no_show: "No asistió",
  noShow: "Marcar que no asistió",
  cancelled: "Cancelada",
  confirm: "Confirmar cita",
  attended: "Marcar como atendida",
  edit: "Editar datos",
  reschedule: "Reprogramar",
  cancel: "Cancelar cita",
  back: "Volver",
  save: "Guardar",
  saving: "Guardando…",
  create: "Crear cita aquí",
  createTitle: "Nueva cita",
  createHint: "Agenda a un paciente que llamó o vino al consultorio. El correo es opcional.",
  createSubmit: "Agendar cita",
  block: "Bloquear este horario",
  blockNote: "Nota privada (opcional)",
  unblock: "Quitar bloqueo",
  enable: "Activar este horario",
  disable: "Quitar este horario",
  enableHint: "Actívalo para que los pacientes puedan reservarlo o para agendar una cita aquí.",
  pickNewTime: "Elige el nuevo horario (mismo consultorio, próximas 3 semanas):",
  noFree: "No hay horarios libres en las próximas 3 semanas. Activa más horarios en el calendario.",
  moveTo: "Mover a",
  cancelReason: "Mensaje para el paciente (opcional)",
  cancelConfirm: "Sí, cancelar la cita",
  cancelHint: "El horario queda libre otra vez. Si el paciente dejó correo, le avisamos.",
  done: {
    created: "Cita creada.",
    saved: "Datos guardados.",
    moved: "Cita reprogramada.",
    confirmed: "Cita confirmada.",
    attended: "Cita marcada como atendida.",
    noShow: "Cita marcada: no asistió.",
    cancelled: "Cita cancelada.",
    cancelledMail: "Cita cancelada. Le enviamos un correo al paciente.",
    blocked: "Horario bloqueado.",
    unblocked: "Bloqueo quitado.",
  },
  pastNote: "Este horario ya pasó.",
  blockedNote: "Nota",
  noEmail: "Sin correo",
  openRecord: "Buscar expediente",
};
type Copy = typeof ES;
const EN: Copy = {
  title: "Agenda",
  close: "Close",
  free: "Open time",
  off: "Unavailable time",
  blocked: "Blocked time",
  booked: "Appointment",
  patient: "Patient",
  cedula: "Cédula (ID)",
  cedulaGuardian: "Guardian's cédula",
  cedulaAdd: "No cédula — add it",
  cedulaRequired: "Enter the full cédula (000-0000000-0).",
  cedulaKnown: "Registered patient: {name}",
  openBookedRecord: "Open patient record",
  phone: "Phone",
  email: "Email",
  status: "Status",
  location: "Location",
  pending: "Pending",
  confirmed: "Confirmed",
  completed: "Attended",
  no_show: "Did not attend",
  noShow: "Mark as did not attend",
  cancelled: "Cancelled",
  confirm: "Confirm appointment",
  attended: "Mark as attended",
  edit: "Edit details",
  reschedule: "Reschedule",
  cancel: "Cancel appointment",
  back: "Back",
  save: "Save",
  saving: "Saving…",
  create: "Book a patient here",
  createTitle: "New appointment",
  createHint: "Book a patient who called or walked in. Email is optional.",
  createSubmit: "Book appointment",
  block: "Block this time",
  blockNote: "Private note (optional)",
  unblock: "Remove block",
  enable: "Open this time",
  disable: "Close this time",
  enableHint: "Open it so patients can book it, or to book a patient here.",
  pickNewTime: "Pick the new time (same location, next 3 weeks):",
  noFree: "No open times in the next 3 weeks. Open more times in the calendar.",
  moveTo: "Move to",
  cancelReason: "Message for the patient (optional)",
  cancelConfirm: "Yes, cancel it",
  cancelHint: "The time becomes free again. If the patient left an email, we let them know.",
  done: {
    created: "Appointment booked.",
    saved: "Details saved.",
    moved: "Appointment rescheduled.",
    confirmed: "Appointment confirmed.",
    attended: "Marked as attended.",
    noShow: "Marked as did not attend.",
    cancelled: "Appointment cancelled.",
    cancelledMail: "Appointment cancelled. We emailed the patient.",
    blocked: "Time blocked.",
    unblocked: "Block removed.",
  },
  pastNote: "This time has passed.",
  blockedNote: "Note",
  noEmail: "No email",
  openRecord: "Find record",
};

type AgendaPanelProps = {
  token: string;
  cell: AgendaCell;
  locations: PracticeLocation[];
  onClose: () => void;
  /** After any change: reload bookings, blocks and the grid. `focus` = booking to keep selected. */
  onChanged: (opts: { message: string; focus?: Booking }) => void;
};

type Step = "main" | "edit" | "reschedule" | "cancel" | "create";

const DAY = 86400000;

/** Side panel for one agenda cell: bookings, cancel, block. */
export function AgendaPanel({ token, cell, locations, onClose, onChanged }: AgendaPanelProps) {
  const { lang } = useI18n();
  const c = lang === "en" ? EN : ES;
  const [step, setStep] = useState<Step>("main");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const b = cell.booking;
  const [name, setName] = useState(b?.patientName ?? "");
  const [phone, setPhone] = useState(b?.phone ?? "");
  const [email, setEmail] = useState(b?.email ?? "");
  const [cedula, setCedula] = useState(b?.cedula ? formatCedulaTyping(b.cedula) : "");
  const [cedulaErr, setCedulaErr] = useState(false);
  const [known, setKnown] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [free, setFree] = useState<Slot[] | null>(null);
  const [newSlot, setNewSlot] = useState<string>("");
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setStep("main");
    setErr(null);
    setName(cell.booking?.patientName ?? "");
    setPhone(cell.booking?.phone ?? "");
    setEmail(cell.booking?.email ?? "");
    setReason("");
    setNote("");
    setNewSlot("");
    // Reset only when a different cell/booking opens, not when the same booking object re-renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cell.start, cell.booking?.id]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (step !== "reschedule" || !b) return;
    let alive = true;
    setFree(null);
    const from = new Date().toISOString();
    const to = new Date(Date.now() + 21 * DAY).toISOString();
    api
      .getMySlots(token, { locationId: b.locationId, from, to })
      .then((slots) => {
        if (!alive) return;
        setFree(
          slots
            .filter((s) => (s.status ? s.status === "open" : s.available !== false))
            .filter((s) => new Date(s.start).getTime() > Date.now() && s.id !== b.slotId)
            .sort((x, y) => x.start.localeCompare(y.start))
        );
      })
      .catch((e) => alive && setErr(e instanceof ApiError ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [step, b, token]);

  async function run<T>(fn: () => Promise<T>, after: (r: T) => void) {
    setBusy(true);
    setErr(null);
    try {
      after(await fn());
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const past = new Date(cell.start).getTime() <= Date.now();
  const loc = locations.find((l) => l.id === (b?.locationId ?? cell.locationId));
  const when = `${formatDate(drDateKey(cell.start), lang)} · ${formatTime(toDrWallClock(cell.start).time, lang)} – ${formatTime(toDrWallClock(cell.end).time, lang)}`;
  const heading = b ? c.booked : cell.state === "blocked" ? c.blocked : cell.state === "open" ? c.free : c.off;

  function submitCreate(e: FormEvent) {
    e.preventDefault();
    if (!cell.slotId) return;
    void run(
      async () => {
        if (!isCompleteCedula(cedula)) {
          setCedulaErr(true);
          throw new Error(c.cedulaRequired);
        }
        return api.createMyBooking({ slotId: cell.slotId!, patientName: name.trim(), phone: phone.trim(), cedula, email: email.trim() || undefined }, token);
      },
      (bk) => onChanged({ message: c.done.created, focus: bk })
    );
  }

  /** Existing patient: once the cédula is complete, look it up (access-logged) and fill the name. */
  function onCedula(v: string) {
    const f = formatCedulaTyping(v);
    setCedula(f);
    setCedulaErr(false);
    setKnown(null);
    if (!isCompleteCedula(f)) return;
    emrApi
      .lookupPatient(token, { cedula: f })
      .then((p) => {
        setKnown(p.name);
        setName((n) => (n.trim() ? n : p.name));
      })
      .catch(() => undefined);
  }

  function submitEdit(e: FormEvent) {
    e.preventDefault();
    if (!b) return;
    void run(
      async () => {
        if (cedula && !isCompleteCedula(cedula)) {
          setCedulaErr(true);
          throw new Error(c.cedulaRequired);
        }
        return api.updateMyBooking(b.id, { patientName: name.trim(), phone: phone.trim(), email: email.trim(), ...(cedula ? { cedula } : {}) }, token);
      },
      (bk) => onChanged({ message: c.done.saved, focus: bk })
    );
  }

  function blockThis() {
    const s = toDrWallClock(cell.start);
    const e = toDrWallClock(cell.end);
    void run(
      () =>
        api.createBlock(
          { startDate: s.date, endDate: s.date, allDay: false, startTime: s.time, endTime: e.time, locationId: cell.locationId, note: note.trim() || undefined },
          token
        ),
      () => onChanged({ message: c.done.blocked })
    );
  }

  const statusLabel = b ? (c as unknown as Record<string, string>)[b.status] ?? b.status : "";

  return (
    <ModalPortal>
      <div className="agenda-backdrop" role="presentation" onClick={onClose}>
        <aside
          className="agenda-panel"
          role="dialog"
          aria-modal="true"
          aria-labelledby="agenda-panel-title"
          data-testid="agenda-panel"
          onClick={(e) => e.stopPropagation()}
        >
          <header className="agenda-panel__head">
            <div>
              <p className="agenda-panel__eyebrow">{c.title}</p>
              <h2 id="agenda-panel-title">{heading}</h2>
              <p className="agenda-panel__when">{when}</p>
              {loc ? <p className="muted small">{locationOptionLabel(loc)}</p> : null}
            </div>
            <button ref={closeRef} type="button" className="agenda-panel__close" aria-label={c.close} onClick={onClose}>
              ×
            </button>
          </header>

          {err && <StatusMessage kind="error">{err}</StatusMessage>}

          {b && step === "main" && (
            <div className="agenda-panel__body">
              <dl className="agenda-facts">
                <dt>{c.patient}</dt>
                <dd data-testid="agenda-patient">{b.patientName}</dd>
                {b.cedula ? (
                  <>
                    <dt>{b.cedulaIsGuardian ? c.cedulaGuardian : c.cedula}</dt>
                    <dd data-testid="agenda-cedula">
                      {formatCedulaTyping(b.cedula)}
                      {b.cedulaHasRecord ? (
                        <>
                          {" · "}
                          {/* Cédula travels in router state, never in the URL; the lookup applies access rules + access log. */}
                          <Link to="/buscar-paciente" state={{ cedula: b.cedula }} data-testid="agenda-open-record">
                            {c.openBookedRecord}
                          </Link>
                        </>
                      ) : null}
                    </dd>
                  </>
                ) : (
                  <>
                    <dt>{c.cedula}</dt>
                    <dd data-testid="agenda-cedula-missing">
                      <button type="button" className="linkish" onClick={() => setStep("edit")}>
                        {c.cedulaAdd}
                      </button>
                    </dd>
                  </>
                )}
                <dt>{c.phone}</dt>
                <dd>
                  <a href={`tel:${b.phone.replace(/[^0-9+]/g, "")}`}>{b.phone}</a>
                </dd>
                <dt>{c.email}</dt>
                <dd>{b.email ? <a href={`mailto:${b.email}`}>{b.email}</a> : <span className="muted">{c.noEmail}</span>}</dd>
                <dt>{c.status}</dt>
                <dd>
                  <span className={`agenda-status agenda-status--${b.status}`}>{statusLabel}</span>
                </dd>
              </dl>
              {b.status !== "cancelled" && (
                <div className="agenda-actions">
                  {(b.status === "pending" || (b.status === "confirmed" && Date.parse(b.end) <= Date.now())) && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy}
                      data-testid="agenda-confirm"
                      onClick={() =>
                        void run(() => api.confirmMyBooking(b.id, token), (bk) =>
                          onChanged({ message: bk.status === "completed" ? c.done.attended : c.done.confirmed, focus: bk })
                        )
                      }
                    >
                      {b.status === "pending" ? c.confirm : c.attended}
                    </button>
                  )}
                  {b.status === "confirmed" && Date.parse(b.end) <= Date.now() && (
                    <button type="button" className="btn btn-secondary" disabled={busy} data-testid="agenda-no-show"
                      onClick={() => void run(() => api.noShowMyBooking(b.id, token), (bk) => onChanged({ message: c.done.noShow, focus: bk }))}>
                      {c.noShow}
                    </button>
                  )}
                  {b.status !== "completed" && b.status !== "no_show" && (
                    <>
                      <button type="button" className="btn btn-secondary" data-testid="agenda-edit" onClick={() => setStep("edit")}>
                        {c.edit}
                      </button>
                      {!past && (
                        <button type="button" className="btn btn-secondary" data-testid="agenda-reschedule" onClick={() => setStep("reschedule")}>
                          {c.reschedule}
                        </button>
                      )}
                      {!past && (
                        <button type="button" className="btn btn-danger" data-testid="agenda-cancel" onClick={() => setStep("cancel")}>
                          {c.cancel}
                        </button>
                      )}
                    </>
                  )}
                  <a className="btn btn-secondary" href="/buscar-paciente">
                    {c.openRecord}
                  </a>
                </div>
              )}
            </div>
          )}

          {b && step === "edit" && (
            <form className="agenda-panel__body agenda-form" onSubmit={submitEdit}>
              <label>
                {c.cedula}
                <input value={cedula} onChange={(e) => onCedula(e.target.value)} inputMode="numeric" maxLength={13} placeholder="000-0000000-0" aria-invalid={cedulaErr || undefined} data-testid="agenda-edit-cedula" />
                {cedulaErr ? <span className="field-error small" role="alert">{c.cedulaRequired}</span> : null}
              </label>
              <label>
                {c.patient}
                <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
              </label>
              <label>
                {c.phone}
                <input value={phone} onChange={(e) => setPhone(e.target.value)} required maxLength={40} inputMode="tel" />
              </label>
              <label>
                {c.email}
                <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" maxLength={254} />
              </label>
              <div className="agenda-actions">
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? c.saving : c.save}
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setStep("main")}>
                  {c.back}
                </button>
              </div>
            </form>
          )}

          {b && step === "reschedule" && (
            <div className="agenda-panel__body">
              <p className="small">{c.pickNewTime}</p>
              {free === null && !err && <StatusMessage kind="loading">…</StatusMessage>}
              {free && free.length === 0 && <StatusMessage kind="empty">{c.noFree}</StatusMessage>}
              {free && free.length > 0 && (
                <div className="agenda-slot-list" role="listbox" aria-label={c.reschedule}>
                  {free.slice(0, 60).map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      role="option"
                      aria-selected={newSlot === s.id}
                      className={`agenda-slot${newSlot === s.id ? " is-selected" : ""}`}
                      onClick={() => setNewSlot(s.id)}
                    >
                      {formatDateTime(s.start, lang)}
                    </button>
                  ))}
                </div>
              )}
              <div className="agenda-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || !newSlot}
                  data-testid="agenda-reschedule-submit"
                  onClick={() =>
                    void run(() => api.rescheduleMyBooking(b.id, newSlot, token), (bk) => onChanged({ message: c.done.moved, focus: bk }))
                  }
                >
                  {newSlot ? `${c.moveTo} ${formatDateTime(free?.find((s) => s.id === newSlot)?.start ?? "", lang)}` : c.reschedule}
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setStep("main")}>
                  {c.back}
                </button>
              </div>
            </div>
          )}

          {b && step === "cancel" && (
            <div className="agenda-panel__body agenda-form">
              <p className="small muted">{c.cancelHint}</p>
              <label>
                {c.cancelReason}
                <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={1000} />
              </label>
              <div className="agenda-actions">
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={busy}
                  data-testid="agenda-cancel-submit"
                  onClick={() =>
                    void run(() => api.cancelMyBooking(b.id, reason.trim(), token), (r) =>
                      onChanged({ message: r.emailSent ? c.done.cancelledMail : c.done.cancelled })
                    )
                  }
                >
                  {c.cancelConfirm}
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setStep("main")}>
                  {c.back}
                </button>
              </div>
            </div>
          )}

          {!b && step === "main" && (
            <div className="agenda-panel__body">
              {past && <StatusMessage kind="empty">{c.pastNote}</StatusMessage>}
              {cell.state === "blocked" && cell.block && (
                <>
                  {cell.block.note ? (
                    <p className="small">
                      <strong>{c.blockedNote}:</strong> {cell.block.note}
                    </p>
                  ) : null}
                  <div className="agenda-actions">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={busy}
                      data-testid="agenda-unblock"
                      onClick={() => void run(() => api.deleteBlock(cell.block!.id, token), () => onChanged({ message: c.done.unblocked }))}
                    >
                      {c.unblock}
                    </button>
                  </div>
                </>
              )}
              {!past && cell.state === "open" && (
                <div className="agenda-actions">
                  <button type="button" className="btn btn-primary" data-testid="agenda-create" disabled={!cell.slotId} onClick={() => setStep("create")}>
                    {c.create}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy}
                    data-testid="agenda-disable"
                    onClick={() => void run(() => cell.toggleAvailability(), () => onChanged({ message: c.disable }))}
                  >
                    {c.disable}
                  </button>
                </div>
              )}
              {!past && cell.state === "off" && (
                <>
                  <p className="small muted">{c.enableHint}</p>
                  <div className="agenda-actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy}
                      data-testid="agenda-enable"
                      onClick={() => void run(() => cell.toggleAvailability(), () => onChanged({ message: c.enable }))}
                    >
                      {c.enable}
                    </button>
                  </div>
                </>
              )}
              {!past && (cell.state === "open" || cell.state === "off") && (
                <div className="agenda-form agenda-block">
                  <label>
                    {c.blockNote}
                    <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Ej.: Congreso" />
                  </label>
                  <div className="agenda-actions">
                    <button type="button" className="btn btn-secondary" disabled={busy} data-testid="agenda-block" onClick={blockThis}>
                      {c.block}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {!b && step === "create" && (
            <form className="agenda-panel__body agenda-form" onSubmit={submitCreate}>
              <h3>{c.createTitle}</h3>
              <p className="small muted">{c.createHint}</p>
              <label>
                {c.cedula} *
                <input
                  value={cedula}
                  onChange={(e) => onCedula(e.target.value)}
                  required
                  inputMode="numeric"
                  maxLength={13}
                  placeholder="000-0000000-0"
                  aria-invalid={cedulaErr || undefined}
                  data-testid="agenda-new-cedula"
                />
                {cedulaErr ? <span className="field-error small" role="alert">{c.cedulaRequired}</span> : null}
                {known ? <span className="small muted" data-testid="agenda-new-known">{c.cedulaKnown.replace("{name}", known)}</span> : null}
              </label>
              <label>
                {c.patient}
                <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} data-testid="agenda-new-name" />
              </label>
              <label>
                {c.phone}
                <input value={phone} onChange={(e) => setPhone(e.target.value)} required maxLength={40} inputMode="tel" data-testid="agenda-new-phone" />
              </label>
              <label>
                {c.email}
                <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" maxLength={254} />
              </label>
              <div className="agenda-actions">
                <button type="submit" className="btn btn-primary" disabled={busy} data-testid="agenda-new-submit">
                  {busy ? c.saving : c.createSubmit}
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setStep("main")}>
                  {c.back}
                </button>
              </div>
            </form>
          )}
        </aside>
      </div>
    </ModalPortal>
  );
}
