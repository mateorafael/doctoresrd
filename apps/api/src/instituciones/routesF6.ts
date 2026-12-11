/**
 * Instituciones F6 — anuncios públicos y reseñas de la institución (separadas de las de médicos).
 * Reseña: un paciente con sesión, que tuvo una cita pasada (no cancelada) con un médico afiliado activo, una por
 * institución (puede editarla). Moderación: solo el administrador de DoctoresRD oculta/publica. La institución no
 * puede borrar ni editar reseñas. Bitácora solo con IDs.
 */
import { Router } from "express";
import { bookings } from "../data/fake";
import { requireAdminAuth, requirePatientAuth } from "../middleware/auth";
import { createLimiter, sendRateLimited } from "../services/rateLimit";
import { getClientIp, hashClientIp } from "../services/reviewSecurity";
import { buildActorSnapshot } from "../auxiliares/audit";
import { newId } from "../auxiliares/staff/crypto";
import { instDb } from "./db";
import { instCsrf, requireInst } from "./auth";
import { instAudit, invalid, notFound, requireInstPerm, text, wrap } from "./common";
import { instChainKey } from "./permissions";

const reviewLimiter = createLimiter(10, 60 * 60_000, "inst-review");
/** Approved institution by id. */
const approved = (id: string) => instDb().instInstitution.findFirst({ where: { id, status: "aprobada" }, select: { id: true } });
/** Filter for announcements not yet expired. */
const activeAnn = (institutionId: string) => ({ institutionId, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] });

/** A patient may review an institution after an appointment with one of its doctors. */
async function canReviewInstitution(patientId: string, institutionId: string): Promise<boolean> {
  const affs = await instDb().instAffiliation.findMany({ where: { institutionId, status: "activa" }, select: { doctorId: true } });
  const docs = new Set(affs.map((a) => a.doctorId));
  const now = Date.now();
  return bookings.some((b) => b.patientId === patientId && docs.has(b.doctorId) && b.status !== "cancelled" && +new Date(b.start) < now);
}

/** Announcements and reviews routes. */
export function instF6Router(): Router {
  const r = Router();
  r.use(instCsrf);

  // ----- anuncios -----
  r.get("/anuncios", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.profile.edit");
    res.json({ announcements: await instDb().instAnnouncement.findMany({ where: { institutionId: req.inst!.institution.id }, orderBy: { createdAt: "desc" }, take: 50 }) });
  }));
  /** Posts an announcement. */
  r.post("/anuncios", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.profile.edit");
    const c = req.inst!;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const title = text(b.title, 120), body = text(b.body, 2000);
    if (!title || !body) throw invalid("Título y texto son obligatorios.");
    const expiresAt = b.expiresAt ? new Date(String(b.expiresAt)) : null;
    if (expiresAt && (isNaN(+expiresAt) || +expiresAt <= Date.now())) throw invalid("Fecha de vencimiento inválida.");
    if ((await instDb().instAnnouncement.count({ where: activeAnn(c.institution.id) })) >= 20) throw invalid("Máximo 20 anuncios vigentes.");
    const a = await instDb().instAnnouncement.create({ data: { id: newId("ian"), institutionId: c.institution.id, title, body, expiresAt, createdBy: c.user.id } });
    await instAudit(req, c.chainKey, c.snapshot, "inst.announcement.created", { object: a.id });
    res.status(201).json({ announcement: a });
  }));
  /** Deletes an announcement. */
  r.delete("/anuncios/:id", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.profile.edit");
    const c = req.inst!;
    const d = await instDb().instAnnouncement.deleteMany({ where: { id: String(req.params.id), institutionId: c.institution.id } });
    if (!d.count) throw notFound();
    await instAudit(req, c.chainKey, c.snapshot, "inst.announcement.deleted", { object: String(req.params.id) });
    res.json({ ok: true });
  }));
  /** Public announcements. */
  r.get("/publico/institucion/:id/anuncios", wrap(async (req, res) => {
    if (!(await approved(String(req.params.id)))) throw notFound();
    const rows = await instDb().instAnnouncement.findMany({ where: activeAnn(String(req.params.id)), orderBy: { createdAt: "desc" }, take: 5, select: { id: true, title: true, body: true, createdAt: true, expiresAt: true } });
    res.json({ announcements: rows });
  }));

  // ----- reseñas (públicas) -----
  r.get("/publico/institucion/:id/resenas", wrap(async (req, res) => {
    const id = String(req.params.id);
    if (!(await approved(id))) throw notFound();
    const where = { institutionId: id, status: "publicada" };
    const [agg, rows] = await Promise.all([
      instDb().instReview.aggregate({ where, _avg: { rating: true }, _count: true }),
      instDb().instReview.findMany({ where, orderBy: { createdAt: "desc" }, take: 30, select: { id: true, rating: true, comment: true, createdAt: true } }),
    ]);
    res.json({ count: agg._count, average: agg._avg.rating ? Math.round(agg._avg.rating * 10) / 10 : null, reviews: rows });
  }));
  /** Whether the logged-in patient may review. */
  r.get("/publico/institucion/:id/resenas/puedo", requirePatientAuth, wrap(async (req, res) => {
    const id = String(req.params.id);
    if (!(await approved(id))) throw notFound();
    const mine = await instDb().instReview.findUnique({ where: { institutionId_patientId: { institutionId: id, patientId: req.auth!.sub } }, select: { rating: true, comment: true } });
    res.json({ eligible: await canReviewInstitution(req.auth!.sub, id), mine });
  }));
  /** Creates or updates the patient's review. */
  r.put("/publico/institucion/:id/resenas", requirePatientAuth, wrap(async (req, res) => {
    const id = String(req.params.id);
    const patientId = req.auth!.sub;
    const k = `${patientId}:${hashClientIp(getClientIp(req))}`;
    if (reviewLimiter.isLimited(k)) return sendRateLimited(res, reviewLimiter.retryAfterSeconds(k));
    reviewLimiter.record(k);
    if (!(await approved(id))) throw notFound();
    const b = (req.body ?? {}) as Record<string, unknown>;
    const rating = Number(b.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw invalid("La calificación debe ser de 1 a 5.");
    const comment = text(b.comment, 1000);
    if (!(await canReviewInstitution(patientId, id))) throw invalid("Solo pacientes con una cita pasada con un médico de esta institución pueden reseñarla.", "NOT_ELIGIBLE");
    const rv = await instDb().instReview.upsert({ where: { institutionId_patientId: { institutionId: id, patientId } }, create: { id: newId("irv"), institutionId: id, patientId, rating, comment, ipHash: hashClientIp(getClientIp(req)) }, update: { rating, comment } });
    await instAudit(req, instChainKey(id), buildActorSnapshot({ userId: patientId, role: "patient", name: patientId, ownerType: "patient", ownerId: patientId } as never), "inst.review.saved", { object: rv.id, after: { rating } });
    res.json({ review: { id: rv.id, rating: rv.rating, comment: rv.comment, status: rv.status } });
  }));
  return r;
}

/** Moderación de reseñas de instituciones (administrador de DoctoresRD). */
export function instAdminReviewsRouter(): Router {
  const r = Router();
  r.use(requireAdminAuth);
  /** Reviews of the institution. */
  r.get("/resenas", wrap(async (req, res) => {
    const status = req.query.status === "oculta" ? "oculta" : "publicada";
    res.json({ reviews: await instDb().instReview.findMany({ where: { status }, orderBy: { createdAt: "desc" }, take: 100, select: { id: true, institutionId: true, rating: true, comment: true, status: true, createdAt: true } }) });
  }));
  /** Hides or publishes a review. */
  r.post("/resenas/:id/:act(ocultar|publicar)", wrap(async (req, res) => {
    const rv = await instDb().instReview.findUnique({ where: { id: String(req.params.id) } });
    if (!rv) throw notFound();
    const status = req.params.act === "ocultar" ? "oculta" : "publicada";
    await instDb().instReview.update({ where: { id: rv.id }, data: { status } });
    const sub = req.auth!.sub;
    await instAudit(req, instChainKey(rv.institutionId), buildActorSnapshot({ userId: sub, role: "admin", name: sub, ownerType: "admin", ownerId: sub } as never), "inst.review.moderated", { object: rv.id, before: { status: rv.status }, after: { status } });
    res.json({ ok: true, status });
  }));
  return r;
}
