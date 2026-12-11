/**
 * Institution registration, login, profile, sites (sedes) and departments,
 * plus the admin approval queue.
 */
import { setInstitutionSuspended } from "./lifecycle";
/**
 * F1 — cuenta y verificación. Montado solo con INSTITUCIONES_ENABLED.
 *   POST /instituciones/registro            (público) crea institución "pendiente" + usuario dueño
 *   POST /instituciones/auth/login|logout   GET /instituciones/auth/me   POST /instituciones/auth/reauth
 *   GET/PATCH /instituciones/perfil · CRUD /instituciones/sedes · /instituciones/departamentos (solo hospitales)
 *   /admin/instituciones  cola de verificación (aprobar / rechazar, con correo)
 */
import { Router, type Request } from "express";
import bcrypt from "bcryptjs";
import { LEGAL_VERSION, SPECIALTY_CATALOG } from "@doctoresrd/shared";
import { requireAdminAuth } from "../middleware/auth";
import { createLimiter, sendRateLimited } from "../services/rateLimit";
import { getClientIp, hashClientIp } from "../services/reviewSecurity";
import { isValidEmail, sendMail } from "../services/mail";
import { buildActorSnapshot } from "../auxiliares/audit";
import { newId, passwordProblem } from "../auxiliares/staff/crypto";
import { instDb } from "./db";
import { clearInstCookie, instCsrf, reauth, requireInst, startSession } from "./auth";
import { digits, forbidden, instAudit, invalid, notFound, requireInstPerm, text, wrap } from "./common";
import { INST_TERMS_HASH, INST_TERMS_VERSION } from "./legal";
import { instChainKey } from "./permissions";

const BCRYPT_ROUNDS = 10;
const DUMMY = bcrypt.hashSync("dummy-password-for-timing-only", BCRYPT_ROUNDS);
/** Hashed client IP (raw IPs are not stored). */
const ipHash = (req: Request) => hashClientIp(getClientIp(req));

/** Institution fields shown publicly. */
function publicView(i: { id: string; kind: string; name: string; status: string; city: string }) {
  return { id: i.id, kind: i.kind, name: i.name, status: i.status, city: i.city };
}
/** Validates the registration form. */
function parseRegistration(b: Record<string, unknown>) {
  const kind = b.kind === "clinica" || b.kind === "hospital" ? b.kind : null;
  if (!kind) throw invalid("Elige clínica u hospital.");
  const name = text(b.name, 160), healthPermit = text(b.healthPermit, 80), address = text(b.address, 240), city = text(b.city, 80), phone = text(b.phone, 30), responsibleName = text(b.responsibleName, 120);
  if (!name || !healthPermit || !address || !city || !phone || !responsibleName) throw invalid("Completa todos los campos obligatorios.");
  const rnc = digits(b.rnc);
  if (rnc.length !== 9 && rnc.length !== 11) throw invalid("RNC inválido (9 u 11 dígitos).");
  const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
  if (!isValidEmail(email) || email.length > 160) throw invalid("Correo inválido.");
  if (b.acceptTerms !== true || b.termsVersion !== INST_TERMS_VERSION) throw invalid("Debes aceptar los Términos para Instituciones vigentes.", "TERMS_REQUIRED");
  if (b.acceptPrivacy !== true || b.privacyVersion !== LEGAL_VERSION) throw invalid("Debes aceptar la Política de Privacidad vigente.", "TERMS_REQUIRED");
  const pw = passwordProblem(b.password, [email, name]);
  if (pw) throw invalid(pw, "WEAK_PASSWORD");
  return { kind, name, healthPermit, address, city, phone, responsibleName, rnc, email, password: b.password as string };
}

/** Institution portal routes. */
export function instF1Router(): Router {
  const r = Router();
  r.use(instCsrf);
  const loginFail = createLimiter(5, 15 * 60_000, "inst-login-fail");
  const perHour = Number(process.env.INST_REGISTER_PER_HOUR);
  const registerLimit = createLimiter(Number.isFinite(perHour) && perHour > 0 ? perHour : 5, 60 * 60_000, "inst-register");

  /** Registers an institution (pending admin approval). */
  r.post("/registro", wrap(async (req, res) => {
    const k = ipHash(req) ?? "ip";
    if (registerLimit.isLimited(k)) return sendRateLimited(res, registerLimit.retryAfterSeconds(k));
    registerLimit.record(k);
    const d = parseRegistration(req.body ?? {});
    const db = instDb();
    const id = newId("inst"), userId = newId("iu");
    const passwordHash = await bcrypt.hash(d.password, BCRYPT_ROUNDS);
    try {
      await db.$transaction([
        db.instInstitution.create({ data: { id, kind: d.kind, name: d.name, rnc: d.rnc, healthPermit: d.healthPermit, address: d.address, city: d.city, phone: d.phone, email: d.email, responsibleName: d.responsibleName, termsVersion: INST_TERMS_VERSION, termsHash: INST_TERMS_HASH, privacyVersion: LEGAL_VERSION, ipHash: ipHash(req) } }),
        db.instUser.create({ data: { id: userId, institutionId: id, email: d.email, name: d.responsibleName, passwordHash, role: "owner" } }),
        db.instSite.create({ data: { id: newId("isd"), institutionId: id, name: "Sede principal", address: d.address, city: d.city, phone: d.phone } }),
      ]);
    } catch (e) {
      if ((e as { code?: string }).code === "P2002") throw invalid("Ya existe una cuenta con ese RNC o correo.", "DUPLICATE");
      throw e;
    }
    await instAudit(req, instChainKey(id), buildActorSnapshot({ userId, role: "institution_owner", name: userId, ownerType: "institution", ownerId: id }), "inst.registered", { object: id, after: { kind: d.kind, termsVersion: INST_TERMS_VERSION, privacyVersion: LEGAL_VERSION } });
    res.status(201).json({ institution: { id, status: "pendiente" } });
  }));

  /** Logs in an institution user. */
  r.post("/auth/login", wrap(async (req, res) => {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase().slice(0, 160) : "";
    const key = `e:${email}`;
    if (loginFail.isLimited(key)) return sendRateLimited(res, loginFail.retryAfterSeconds(key));
    const u = email ? await instDb().instUser.findUnique({ where: { email }, include: { institution: true } }) : null;
    const ok = await bcrypt.compare(String(req.body?.password ?? "").slice(0, 256), u?.passwordHash ?? DUMMY);
    if (!u || !ok || u.status !== "activo" || !u.passwordHash || ["rechazada", "suspendida"].includes(u.institution.status)) {
      loginFail.record(key);
      return void res.status(401).json({ error: "Correo o contraseña incorrectos.", code: "INVALID_CREDENTIALS" });
    }
    const { institution, ...user } = u;
    await instDb().instUser.update({ where: { id: u.id }, data: { lastLoginAt: new Date() } });
    await startSession(res, user);
    await instAudit(req, instChainKey(u.institutionId), buildActorSnapshot({ userId: u.id, role: `institution_${u.role}`, name: u.id, ownerType: "institution", ownerId: u.institutionId }), "inst.login", { object: u.id });
    res.json({ user: { id: u.id, role: u.role }, institution: publicView(institution) });
  }));

  /** Logs out. */
  r.post("/auth/logout", requireInst(), wrap(async (req, res) => {
    await instDb().instSession.update({ where: { id: req.inst!.sessionId }, data: { revokedAt: new Date() } });
    clearInstCookie(res);
    res.json({ ok: true });
  }));
  /** Current user and institution. */
  r.get("/auth/me", requireInst(), wrap(async (req, res) => {
    const c = req.inst!;
    res.json({ user: { id: c.user.id, name: c.user.name, role: c.user.role, permissions: c.user.role === "owner" ? ["*"] : c.user.permissions }, institution: publicView(c.institution) });
  }));
  /** Confirms the password again. */
  r.post("/auth/reauth", requireInst(), wrap(async (req, res) => {
    if (!(await reauth(req.inst!, req.body?.password))) return void res.status(401).json({ error: "Contraseña incorrecta.", code: "REAUTH_FAILED" });
    res.json({ ok: true });
  }));

  // ----- perfil, sedes, departamentos -----
  r.get("/perfil", requireInst(), wrap(async (req, res) => {
    const c = req.inst!;
    const i = await instDb().instInstitution.findUnique({ where: { id: c.institution.id }, include: { sites: { where: { active: true } }, departments: true } });
    const { termsHash: _h, ipHash: _ip, reviewedBy: _rb, ...rest } = i!;
    res.json({ institution: rest });
  }));
  /** Edits the institution profile. */
  r.patch("/perfil", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.profile.edit");
    const b = req.body ?? {}, data: Record<string, unknown> = {};
    for (const [f, max] of [["name", 160], ["address", 240], ["city", 80], ["phone", 30]] as const) if (f in b) { const v = text(b[f], max); if (!v) throw invalid(`Campo inválido: ${f}.`); data[f] = v; }
    const c = req.inst!;
    await instDb().instInstitution.update({ where: { id: c.institution.id }, data });
    await instAudit(req, c.chainKey, c.snapshot, "inst.profile_updated", { object: c.institution.id, after: { fields: Object.keys(data) } });
    res.json({ ok: true });
  }));
  /** Adds a site. */
  r.post("/sedes", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.profile.edit");
    const name = text(req.body?.name, 120), address = text(req.body?.address, 240), city = text(req.body?.city, 80);
    if (!name || !address || !city) throw invalid("Nombre, dirección y ciudad son obligatorios.");
    const c = req.inst!;
    const site = await instDb().instSite.create({ data: { id: newId("isd"), institutionId: c.institution.id, name, address, city, phone: text(req.body?.phone, 30) } });
    await instAudit(req, c.chainKey, c.snapshot, "inst.site_created", { object: site.id });
    res.status(201).json({ site });
  }));
  /** Removes a site. */
  r.delete("/sedes/:id", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.profile.edit");
    const c = req.inst!;
    const n = await instDb().instSite.updateMany({ where: { id: req.params.id, institutionId: c.institution.id, active: true }, data: { active: false } });
    if (!n.count) throw notFound();
    await instAudit(req, c.chainKey, c.snapshot, "inst.site_deactivated", { object: req.params.id });
    res.json({ ok: true });
  }));
  /** Adds a department. */
  r.post("/departamentos", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.profile.edit");
    const c = req.inst!;
    if (c.institution.kind !== "hospital") throw invalid("Solo los hospitales tienen departamentos.", "NOT_HOSPITAL");
    const name = text(req.body?.name, 120);
    if (!name) throw invalid("El nombre es obligatorio.");
    const ids: unknown = req.body?.specialtyIds ?? [];
    if (!Array.isArray(ids) || ids.length > 60 || !ids.every((s) => typeof s === "string" && SPECIALTY_CATALOG.some((x) => x.id === s))) throw invalid("Especialidades inválidas.");
    const dep = await instDb().instDepartment.create({ data: { id: newId("idp"), institutionId: c.institution.id, name, specialtyIds: ids as string[] } });
    await instAudit(req, c.chainKey, c.snapshot, "inst.department_created", { object: dep.id });
    res.status(201).json({ department: dep });
  }));
  /** Removes a department. */
  r.delete("/departamentos/:id", requireInst(), wrap(async (req, res) => {
    await requireInstPerm(req, "inst.profile.edit");
    const c = req.inst!;
    const n = await instDb().instDepartment.deleteMany({ where: { id: req.params.id, institutionId: c.institution.id } });
    if (!n.count) throw notFound();
    await instAudit(req, c.chainKey, c.snapshot, "inst.department_deleted", { object: req.params.id });
    res.json({ ok: true });
  }));
  return r;
}

// ----- admin: cola de verificación -----
async function decisionMail(to: string, approved: boolean, reason: string | null) {
  const web = (process.env.WEB_BASE_URL ?? "https://www.doctoresrd.com").replace(/\/$/, "");
  await sendMail({
    to,
    tag: approved ? "inst_approved" : "inst_rejected",
    subject: approved ? "DoctoresRD: su institución fue verificada" : "DoctoresRD: no pudimos verificar su institución",
    text: approved
      ? `Su cuenta de institución en DoctoresRD fue verificada. Ya puede entrar en ${web}/instituciones/ingresar.`
      : `No pudimos verificar su cuenta de institución en DoctoresRD.${reason ? `\n\nMotivo: ${reason}` : ""}\n\nPuede escribirnos a contacto@doctoresrd.com.`,
  }).catch(() => undefined);
}
/** Admin routes for institutions. */
export function instAdminRouter(): Router {
  const r = Router();
  r.use(requireAdminAuth);
  /** Lists institutions. */
  r.get("/", wrap(async (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : "pendiente";
    const rows = await instDb().instInstitution.findMany({ where: { status }, orderBy: { createdAt: "asc" }, take: 200 });
    res.json({ institutions: rows.map(({ termsHash: _h, ipHash: _ip, ...x }) => x) });
  }));
  for (const action of ["suspender", "reactivar"] as const) r.post(`/:id/${action}`, wrap(async (req, res) => {
    const row = await setInstitutionSuspended(String(req.params.id), action === "suspender", { id: req.auth!.sub, role: "admin" });
    await instAudit(req, instChainKey(row.id), buildActorSnapshot({ userId: req.auth!.sub, role: "admin", name: req.auth!.sub }), action === "suspender" ? "inst.suspended" : "inst.reactivated", { object: row.id });
    res.json({ ok: true, status: row.status });
  }));
  const decide = (approved: boolean) => wrap(async (req, res) => {
    const db = instDb();
    const i = await db.instInstitution.findUnique({ where: { id: req.params.id } });
    if (!i) throw notFound();
    if (i.status === "suspendida") throw invalid("Usa la reactivación para una institución suspendida.", "INSTITUTION_SUSPENDED");
    if (approved ? i.status === "aprobada" : i.status === "rechazada") throw invalid("Ya tiene ese estado.", "SAME_STATUS");
    const reason = approved ? null : text(req.body?.reason, 500);
    await db.instInstitution.update({ where: { id: i.id }, data: { status: approved ? "aprobada" : "rechazada", reviewedAt: new Date(), reviewedBy: req.auth!.sub } });
    if (!approved) await db.instSession.updateMany({ where: { userId: { in: (await db.instUser.findMany({ where: { institutionId: i.id }, select: { id: true } })).map((u) => u.id) }, revokedAt: null }, data: { revokedAt: new Date() } });
    await instAudit(req, instChainKey(i.id), buildActorSnapshot({ userId: req.auth!.sub, role: "admin", name: req.auth!.sub }), approved ? "inst.approved" : "inst.rejected", { object: i.id, before: { status: i.status } });
    await decisionMail(i.email, approved, reason);
    res.json({ ok: true, status: approved ? "aprobada" : "rechazada" });
  });
  /** Approves an institution. */
  r.post("/:id/aprobar", decide(true));
  /** Rejects an institution. */
  r.post("/:id/rechazar", decide(false));
  return r;
}
void forbidden;
