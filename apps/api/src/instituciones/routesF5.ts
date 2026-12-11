/**
 * Instituciones F5 — agenda central y panel del administrador. Sin datos clínicos.
 * La recepción ve/gestiona solo las citas de médicos con afiliación activa que lo permitan (permiso por médico,
 * agendaAccess), verificado en cada solicitud. Bitácora solo con IDs.
 */
import { Router } from "express";
import { bookings, getDoctor } from "../data/fake";
import { requireDoctorAuth } from "../middleware/auth";
import { buildActorSnapshot } from "../auxiliares/audit";
import { notify } from "../auxiliares/notifications";
import { cancelBooking } from "../services/bookingCancellation";
import { getCancellationStore, notifyBookingCancelled } from "../routes/bookingCancel";
import { instDb } from "./db";
import { instCsrf, requireInst } from "./auth";
import { InstError, instAudit, invalid, notFound, requireInstPerm, text, wrap } from "./common";
import { instChainKey } from "./permissions";

const AGENDA_ACCESS = ["none", "view", "manage"] as const;
const DAY = 86_400_000;

/** Doctors who share their agenda with the institution. */
async function sharedDoctors(institutionId: string) {
  const rows = await instDb().instAffiliation.findMany({ where: { institutionId, status: "activa", agendaAccess: { in: ["view", "manage"] } }, select: { doctorId: true, agendaAccess: true } });
  return new Map(rows.map((r) => [r.doctorId, r.agendaAccess]));
}

/** Shared agenda routes. */
export function instF5Router(): Router {
  const r = Router();
  r.use(instCsrf);

  /** Appointments of the shared doctors. */
  r.get("/agenda", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.agenda.view");
    const c = req.inst!;
    const from = req.query.desde ? new Date(String(req.query.desde)) : new Date(Date.now() - DAY);
    const to = req.query.hasta ? new Date(String(req.query.hasta)) : new Date(from.getTime() + 15 * DAY);
    if (isNaN(+from) || isNaN(+to) || to <= from || +to - +from > 62 * DAY) throw invalid("Rango de fechas inválido (máximo 62 días).");
    const access = await sharedDoctors(c.institution.id);
    const doctorId = typeof req.query.medico === "string" ? req.query.medico : null;
    const canManage = c.actor.role === "owner" || c.actor.permissions.includes("inst.agenda.manage");
    const rows = bookings
      .filter((b) => access.has(b.doctorId) && (!doctorId || b.doctorId === doctorId) && +new Date(b.start) >= +from && +new Date(b.start) < +to)
      .sort((a, b) => a.start.localeCompare(b.start))
      .slice(0, 500)
      .map((b) => ({ id: b.id, doctorId: b.doctorId, doctorName: getDoctor(b.doctorId)?.name ?? "", start: b.start, end: b.end, status: b.status, patientName: b.patientName, phone: b.phone, canManage: canManage && access.get(b.doctorId) === "manage" && b.status !== "cancelled" }));
    res.json({ bookings: rows, doctors: [...access.keys()].map((id) => ({ id, name: getDoctor(id)?.name ?? "", access: access.get(id) })) });
  }));

  /** Cancels an appointment (patient is notified). */
  r.post("/agenda/:bookingId/cancelar", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.agenda.manage");
    const c = req.inst!;
    const b = bookings.find((x) => x.id === String(req.params.bookingId));
    if (!b || (await sharedDoctors(c.institution.id)).get(b.doctorId) !== "manage") throw notFound();
    const reason = text((req.body ?? {}).reason, 300) ?? undefined;
    const out = cancelBooking(getCancellationStore(), { bookingId: b.id, doctorId: b.doctorId, reason });
    if (!out.ok) throw new InstError(out.status, out.code, out.error);
    await instAudit(req, c.chainKey, c.snapshot, "inst.agenda.booking_cancelled", { object: b.id, after: { doctorId: b.doctorId } });
    await notify({ recipientType: "doctor", recipientId: b.doctorId, type: "inst_booking_cancelled", payload: { bookingId: b.id, institutionId: c.institution.id } }).catch(() => undefined);
    const notice = await notifyBookingCancelled(out.booking);
    res.json({ ok: true, emailSent: notice.emailSent });
  }));

  /** Panel del administrador: solo conteos (sin pacientes ni datos clínicos). */
  r.get("/panel", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.staff.manage");
    const c = req.inst!;
    const db = instDb();
    const [activos, pendientes, usuarios] = await Promise.all([
      db.instAffiliation.count({ where: { institutionId: c.institution.id, status: "activa" } }),
      db.instAffiliation.count({ where: { institutionId: c.institution.id, status: { in: ["pendiente_medico", "pendiente_institucion"] } } }),
      db.instUser.count({ where: { institutionId: c.institution.id, status: "activo" } }),
    ]);
    const access = await sharedDoctors(c.institution.id);
    const now = Date.now();
    const citas7d = bookings.filter((b) => access.has(b.doctorId) && b.status !== "cancelled" && +new Date(b.start) >= now && +new Date(b.start) < now + 7 * DAY).length;
    res.json({ medicosActivos: activos, afiliacionesPendientes: pendientes, usuariosActivos: usuarios, medicosConAgendaCompartida: access.size, citasProximos7Dias: citas7d });
  }));
  return r;
}

/** Médico: decide si la recepción de la institución ve o gestiona su agenda. */
export function doctorAgendaRouter(): Router {
  const r = Router();
  r.use(requireDoctorAuth, instCsrf);
  /** Doctor turns agenda sharing on or off for an affiliation. */
  r.patch("/afiliaciones/:id/agenda", wrap(async (req, res) => {
    const doctorId = req.auth!.sub;
    const access = (req.body ?? {}).access;
    if (!AGENDA_ACCESS.includes(access)) throw invalid("Acceso inválido.");
    const a = await instDb().instAffiliation.findFirst({ where: { id: String(req.params.id), doctorId, status: "activa" } });
    if (!a) throw notFound();
    const changed = await instDb().instAffiliation.updateMany({ where: { id: a.id, status: "activa" }, data: { agendaAccess: access } });
    if (!changed.count) throw new InstError(409, "INVALID_STATE", "La afiliación ya no está activa.");
    await instAudit(req, instChainKey(a.institutionId), buildActorSnapshot({ userId: doctorId, role: "doctor", name: doctorId, ownerType: "doctor", ownerId: doctorId }), "inst.agenda.access_changed", { object: a.id, before: { access: a.agendaAccess }, after: { access } });
    res.json({ ok: true, agendaAccess: access });
  }));
  return r;
}
