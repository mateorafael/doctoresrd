/**
 * Dependientes: people under 18 (DR calendar) inside a guardian's profile.
 *
 *   GET   /patients/me/dependents                    guardian patient: list
 *   POST  /patients/me/dependents                    guardian patient: create
 *   PATCH /patients/me/dependents/:id                guardian patient: name / cédula (once) / photo
 *   POST  /patients/me/dependents/:id/migrate        guardian patient: "Migrar a cuenta común" (18+)
 *   POST  /patients/:id/dependents                   doctor (opened the guardian patient): create
 *   POST  /patients/dependents                       REMOVED (410 TUTOR_REQUIRED): a dependent always needs an adult tutor
 *   POST  /patients/dependents/:id/migrate           doctor who created it: "Migrar a cuenta común" (18+)
 *
 * (A guardian patient reads a dependent's record at GET /patients/me/dependents/:id/record, in
 * records.ts; doctors treat dependents through the normal lookup / record flows.)
 * A dependent has no email and no password: it can't log in. Every write is appended to the
 * access log FIRST (fail-closed, 503). Migration is refused before the 18th birthday, server-side.
 */
import { Router, type Request, type Response } from "express";
import {
  cedulaCheckDigitOk,
  formatCedula,
  formatRecoveryCode,
  isDependentAge,
  isMigratableAge,
  maskCedula,
  normalizeCedula,
  parseBirthDate,
  type AccessLogAction,
  type AccountRole,
  type DependentSummary,
  type MigrateDependentResult,
} from "@doctoresrd/shared";
import { insuranceAuditDiff, normalizeInsurances, type InsurancePolicy } from "@doctoresrd/shared";
import {
  createDependent,
  guardianError,
  dependentsOf,
  findPatientByCedula,
  findPatientByEmail,
  getPatient,
  hashRecoveryCode,
  generateRecoveryCode,
  isPatientClaimed,
  newPatientId,
  toDependentSummary,
  type PatientRecord,
} from "../data/accountStore";
import { startDependentHandoff, ClaimReservationError } from "../services/patientClaim";
import { getAccessLog } from "../data/accessLog";
import { requirePatientAuth, requireRoles } from "../middleware/auth";
import { moduleLogger } from "../observability/logger";
import { MAX_MEDIA_BYTES, getMediaStore, publicApiBase, sniffImageMime } from "../services/media";
import { createLimiter, sendRateLimited } from "../services/rateLimit";
import { getClientIp, hashClientIp } from "../services/reviewSecurity";
import { lookupGate } from "./patientLookup";
import { EMAIL_RE } from "./auth";

const log = moduleLogger("dependents");

/** Dependents (minors under 18) of patients, created by the patient or a doctor. */
export const dependentsRouter = Router();

const DEPENDENT_CREATES_PER_DAY = 20;
const DEPENDENT_MIGRATIONS_PER_DAY = 10;
const createDependentLimiter = createLimiter(DEPENDENT_CREATES_PER_DAY, 24 * 60 * 60 * 1000, "dependents.createDependentLimiter");
const migrateDependentLimiter = createLimiter(DEPENDENT_MIGRATIONS_PER_DAY, 24 * 60 * 60 * 1000, "dependents.migrateDependentLimiter");

/** Error response. */
function bad(res: Response, status: number, code: string, error: string): void {
  res.status(status).json({ error, code });
}

/** User-Agent for the audit log. */
function userAgent(req: Request): string | null {
  const ua = req.headers["user-agent"];
  return typeof ua === "string" ? ua : null;
}

type Actor = { role: AccountRole; id: string };

/** Fail-closed audit write: false (and a 503 sent) when the row can't be written. */
async function audit(req: Request, res: Response, actor: Actor, action: AccessLogAction, patientId: string, entityNote = ""): Promise<boolean> {
  try {
    await getAccessLog().append({
      actorType: actor.role,
      actorId: actor.id,
      patientId,
      action,
      entity: `patient:${patientId}${entityNote ? ` ${entityNote}` : ""}`,
      ipHash: hashClientIp(getClientIp(req)),
      userAgent: userAgent(req),
    });
    return true;
  } catch (err) {
    log.error({ err: { message: (err as Error)?.message }, action }, "dependent audit write failed; refused");
    bad(res, 503, "ACCESS_LOG_FAILED", "No pudimos registrar la acción. Intenta de nuevo en unos segundos.");
    return false;
  }
}

/** The signed-in guardian patient (claimed, active, and not a dependent themself). */
function guardianPatient(req: Request, res: Response): PatientRecord | null {
  const me = getPatient(req.auth!.sub);
  if (!me || !me.active || !isPatientClaimed(me) || me.isDependent) {
    bad(res, 401, "UNAUTHORIZED", "Tu sesión ya no es válida. Inicia sesión de nuevo.");
    return null;
  }
  return me;
}

type Parsed = { name: string; birthDate: string; cedula: string | null; photo: { buf: Buffer; mime: string } | null; insurances: InsurancePolicy[] };

/** Validates the create body (age < 18 on the DR calendar, optional cédula, optional photo). */
function parseCreate(b: Record<string, unknown>, res: Response): Parsed | null {
  const name = typeof b.name === "string" ? b.name.trim().replace(/\s+/g, " ") : "";
  if (name.length < 3 || name.length > 120) {
    bad(res, 400, "INVALID_NAME", "Escribe el nombre completo del dependiente (3 a 120 caracteres).");
    return null;
  }
  const birthDate = parseBirthDate(b.birthDate);
  if (!birthDate || birthDate === "invalid") {
    bad(res, 400, "INVALID_BIRTH_DATE", "Escribe una fecha de nacimiento válida.");
    return null;
  }
  if (!isDependentAge(birthDate)) {
    bad(res, 400, "NOT_A_MINOR", "Un dependiente debe tener menos de 18 años. Las personas de 18 o más necesitan su propia cuenta.");
    return null;
  }
  let cedula: string | null = null;
  if (b.cedula !== undefined && b.cedula !== null && String(b.cedula).trim() !== "") {
    cedula = normalizeCedula(b.cedula);
    if (!cedula) {
      bad(res, 400, "INVALID_CEDULA", "La cédula debe tener 11 dígitos (formato ###-#######-#).");
      return null;
    }
    if (!cedulaCheckDigitOk(cedula)) {
      bad(res, 400, "INVALID_CEDULA_CHECK_DIGIT", "Esa cédula no es válida (el dígito verificador no coincide).");
      return null;
    }
    if (findPatientByCedula(cedula)) {
      bad(res, 409, "CEDULA_TAKEN", "Ya existe un perfil con esa cédula.");
      return null;
    }
  }
  const ins = normalizeInsurances(b.insurances);
  if (!ins.ok) {
    bad(res, 400, ins.code, ins.message);
    return null;
  }
  const photo = parsePhoto(b.photoBase64, res);
  if (photo === "invalid") return null;
  return { name, birthDate, cedula, photo, insurances: ins.value };
}

/** Validates an optional data-URL photo. */
function parsePhoto(raw: unknown, res: Response): { buf: Buffer; mime: string } | null | "invalid" {
  if (raw === undefined || raw === null || raw === "") return null;
  const buf = typeof raw === "string" ? Buffer.from(raw.replace(/^data:[^;]+;base64,/, ""), "base64") : Buffer.alloc(0);
  if (!buf.length || buf.length > MAX_MEDIA_BYTES) {
    bad(res, 400, "PHOTO_TOO_LARGE", "Foto inválida o mayor de 5 MB.");
    return "invalid";
  }
  const mime = sniffImageMime(buf);
  if (!mime) {
    bad(res, 400, "UNSUPPORTED_IMAGE_TYPE", "Formato de imagen no permitido: sube una foto JPG, PNG o WebP.");
    return "invalid";
  }
  return { buf, mime };
}

/** Stores the dependent's photo. */
async function savePhoto(req: Request, ownerId: string, photo: { buf: Buffer; mime: string }): Promise<string> {
  const saved = await getMediaStore().save({
    doctorId: ownerId,
    ownerType: "patient",
    kind: "photo",
    mimeType: photo.mime,
    data: photo.buf,
    baseUrl: publicApiBase(req),
  });
  return saved.url;
}

/* ------------------------------------------------------------------ */
/* Guardian patient                                                    */
/* ------------------------------------------------------------------ */

dependentsRouter.get("/me/dependents", requirePatientAuth, (req, res) => {
  const me = guardianPatient(req, res);
  if (!me) return;
  const now = new Date();
  const items: DependentSummary[] = dependentsOf(me.id).map((d) => toDependentSummary(d, now));
  res.setHeader("Cache-Control", "no-store");
  res.json(items);
});

/** Shared create flow for patients and doctors. */
async function createFlow(req: Request, res: Response, actor: Actor, guardianPatientId: string | null, guardianDoctorId: string | null, alsoLookup: boolean) {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const parsed = parseCreate(b, res);
  if (!parsed) return;
  const key = `${actor.role}:${actor.id}`;
  if (createDependentLimiter.isLimited(key)) {
    sendRateLimited(res, createDependentLimiter.retryAfterSeconds(key), "Creaste muchos dependientes hoy. Inténtalo mañana o escríbenos.");
    return;
  }
  const id = newPatientId();
  const insNote = parsed.insurances.length ? insuranceAuditDiff([], parsed.insurances) : "";
  if (!(await audit(req, res, actor, "patient.create", id, insNote))) return;
  // A doctor who creates a dependent can open it right away (like a doctor-created unclaimed profile).
  if (alsoLookup && !(await audit(req, res, actor, "patient.lookup", id))) return;
  const photoUrl = parsed.photo ? await savePhoto(req, id, parsed.photo) : null;
  let dep: PatientRecord;
  try {
    dep = createDependent({ id, name: parsed.name, birthDate: parsed.birthDate, cedula: parsed.cedula, photoUrl, guardianPatientId, guardianDoctorId });
    if (parsed.insurances.length) dep.insurances = parsed.insurances;
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "CEDULA_TAKEN") return bad(res, 409, "CEDULA_TAKEN", "Ya existe un perfil con esa cédula.");
    if (code === "TUTOR_REQUIRED" || code === "GUARDIAN_NOT_FOUND" || code === "GUARDIAN_IS_DEPENDENT" || code === "GUARDIAN_NOT_ADULT")
      return bad(res, code === "TUTOR_REQUIRED" ? 400 : 409, code, "Un dependiente necesita un tutor: un paciente adulto registrado.");
    throw err;
  }
  createDependentLimiter.record(key);
  log.info({ actor: key, dependent: dep.id, cedula: dep.cedula ? maskCedula(dep.cedula) : null }, "dependent created");
  res.setHeader("Cache-Control", "no-store");
  res.status(201).json(toDependentSummary(dep));
}

/** Patient creates a dependent. */
dependentsRouter.post("/me/dependents", requirePatientAuth, (req, res, next) => {
  (async () => {
    const me = guardianPatient(req, res);
    if (!me) return;
    if (guardianError(me.id) === "GUARDIAN_NOT_ADULT") return bad(res, 409, "GUARDIAN_NOT_ADULT", "El tutor debe ser un paciente adulto (18 años o más).");
    await createFlow(req, res, { role: "patient", id: me.id }, me.id, null, false);
  })().catch(next);
});

/** Patient edits a dependent. */
dependentsRouter.patch("/me/dependents/:id", requirePatientAuth, (req, res, next) => {
  (async () => {
    const me = guardianPatient(req, res);
    if (!me) return;
    const dep = getPatient(String(req.params.id).slice(0, 100));
    if (!dep || !dep.active || !dep.isDependent || dep.guardianPatientId !== me.id) return bad(res, 404, "DEPENDENT_NOT_FOUND", "No encontramos a ese dependiente.");
    const b = (req.body ?? {}) as Record<string, unknown>;
    let name: string | undefined;
    if ("name" in b) {
      name = typeof b.name === "string" ? b.name.trim().replace(/\s+/g, " ") : "";
      if (name.length < 3 || name.length > 120) return bad(res, 400, "INVALID_NAME", "Escribe el nombre completo del dependiente (3 a 120 caracteres).");
    }
    let cedula: string | undefined;
    if (b.cedula !== undefined && b.cedula !== null && String(b.cedula).trim() !== "") {
      if (dep.cedula) return bad(res, 409, "CEDULA_ALREADY_SET", "La cédula ya está registrada y no se puede cambiar aquí.");
      const c = normalizeCedula(b.cedula);
      if (!c) return bad(res, 400, "INVALID_CEDULA", "La cédula debe tener 11 dígitos (formato ###-#######-#).");
      if (!cedulaCheckDigitOk(c)) return bad(res, 400, "INVALID_CEDULA_CHECK_DIGIT", "Esa cédula no es válida (el dígito verificador no coincide).");
      if (findPatientByCedula(c)) return bad(res, 409, "CEDULA_TAKEN", "Ya existe un perfil con esa cédula.");
      cedula = c;
    }
    const photo = parsePhoto(b.photoBase64, res);
    if (photo === "invalid") return;
    if (name === undefined && cedula === undefined && !photo) return bad(res, 400, "NO_CHANGES", "No hay cambios para guardar.");
    if (!(await audit(req, res, { role: "patient", id: me.id }, "dependent.update", dep.id))) return;
    if (name !== undefined) dep.name = name;
    if (cedula !== undefined) {
      if (findPatientByCedula(cedula)) return bad(res, 409, "CEDULA_TAKEN", "Ya existe un perfil con esa cédula.");
      dep.cedula = cedula;
    }
    if (photo) dep.photoUrl = await savePhoto(req, dep.id, photo);
    res.setHeader("Cache-Control", "no-store");
    res.json(toDependentSummary(dep));
  })().catch(next);
});

/* ------------------------------------------------------------------ */
/* Migration: "Migrar a cuenta común" (18+)                            */
/* ------------------------------------------------------------------ */

async function migrateFlow(req: Request, res: Response, actor: Actor, dep: PatientRecord): Promise<void> {
  const b = (req.body ?? {}) as Record<string, unknown>;
  // Server-side age rule: the DR calendar day of the 18th birthday is the first day allowed.
  if (!isMigratableAge(dep.birthDate)) {
    return bad(res, 409, "DEPENDENT_UNDER_18", "Aún no cumple 18 años: solo se puede migrar a cuenta común desde su cumpleaños número 18.");
  }
  const cedula = normalizeCedula(b.cedula);
  if (!cedula) return bad(res, 400, "INVALID_CEDULA", "La cédula es obligatoria: 11 dígitos (formato ###-#######-#).");
  if (!cedulaCheckDigitOk(cedula)) return bad(res, 400, "INVALID_CEDULA_CHECK_DIGIT", "Esa cédula no es válida (el dígito verificador no coincide).");
  const email = typeof b.email === "string" ? b.email.trim().toLowerCase() : "";
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) return bad(res, 400, "INVALID_EMAIL", "El correo es obligatorio y debe ser válido.");
  const clash = (): "CEDULA_TAKEN" | "EMAIL_TAKEN" | null => {
    const byCedula = findPatientByCedula(cedula);
    if (byCedula && byCedula.id !== dep.id) return "CEDULA_TAKEN";
    const byEmail = findPatientByEmail(email);
    if (byEmail && byEmail.id !== dep.id) return "EMAIL_TAKEN";
    return null;
  };
  const first = clash();
  if (first === "CEDULA_TAKEN") return bad(res, 409, first, "Ya existe un perfil con esa cédula.");
  if (first === "EMAIL_TAKEN") return bad(res, 409, first, "Ya existe una cuenta de paciente con ese correo.");
  const key = `${actor.role}:${actor.id}`;
  if (migrateDependentLimiter.isLimited(key)) {
    return sendRateLimited(res, migrateDependentLimiter.retryAfterSeconds(key), "Demasiadas migraciones hoy. Inténtalo mañana.");
  }
  const code = generateRecoveryCode();
  const hash = await hashRecoveryCode(code);
  if (!(await audit(req, res, actor, "dependent.migrate", dep.id))) return;
  // Re-check after the awaits (a racing request may have migrated it or taken the cédula / email).
  if (!dep.isDependent) return bad(res, 409, "NOT_A_DEPENDENT", "Este perfil ya no es un dependiente.");
  const again = clash();
  if (again) return bad(res, 409, again, again === "CEDULA_TAKEN" ? "Ya existe un perfil con esa cédula." : "Ya existe una cuenta de paciente con ese correo.");
  migrateDependentLimiter.record(key);
  let state;
  try { state = await startDependentHandoff(dep, cedula, email, hash, actor.id); }
  catch (err) {
    if (err instanceof ClaimReservationError) return bad(res, 409, "NOT_A_DEPENDENT", "Este perfil ya cambió. Actualiza la página y vuelve a intentarlo.");
    throw err;
  }
  const body: MigrateDependentResult = {
    code: formatRecoveryCode(code),
    expiresAt: state.expiresAt,
    patientName: dep.name,
    cedula: formatCedula(cedula),
    email,
  };
  log.info({ actor: key, patient: dep.id, cedula: maskCedula(cedula) }, "adult dependent handoff started; guardian retained until claim");
  res.setHeader("Cache-Control", "no-store");
  res.status(201).json(body);
}

/** Moves a dependent who turned 18 to their own account (patient side). */
dependentsRouter.post("/me/dependents/:id/migrate", requirePatientAuth, (req, res, next) => {
  (async () => {
    const me = guardianPatient(req, res);
    if (!me) return;
    const dep = getPatient(String(req.params.id).slice(0, 100));
    if (!dep || !dep.active || !dep.isDependent || dep.guardianPatientId !== me.id) return bad(res, 404, "DEPENDENT_NOT_FOUND", "No encontramos a ese dependiente.");
    await migrateFlow(req, res, { role: "patient", id: me.id }, dep);
  })().catch(next);
});

/* ------------------------------------------------------------------ */
/* Doctors                                                             */
/* ------------------------------------------------------------------ */

/** Same gate as Buscar Paciente (active, plan, verified exequátur). */
function doctorGate(req: Request, res: Response): string | null {
  const doctorId = req.auth!.sub;
  const gate = lookupGate("doctor", doctorId);
  if (!gate.ok) {
    res.status(gate.status).json({ error: gate.error, code: gate.code });
    return null;
  }
  return doctorId;
}

// Registered BEFORE "/:id/dependents" so "dependents" is never read as a patient id.
dependentsRouter.post("/dependents", requireRoles("doctor"), (req, res, next) => {
  (async () => {
    const doctorId = doctorGate(req, res);
    if (!doctorId) return;
    // No standalone dependents: they are only created from an ADULT patient's record (POST /patients/:id/dependents).
    void doctorId;
    bad(res, 410, "TUTOR_REQUIRED", "Un dependiente se crea solo desde el perfil de un paciente adulto (su tutor).");
  })().catch(next);
});

/** Same, from the doctor side. */
dependentsRouter.post("/dependents/:id/migrate", requireRoles("doctor"), (req, res, next) => {
  (async () => {
    const doctorId = doctorGate(req, res);
    if (!doctorId) return;
    const dep = getPatient(String(req.params.id).slice(0, 100));
    if (!dep || !dep.active || !dep.isDependent || dep.guardianDoctorId !== doctorId) return bad(res, 404, "DEPENDENT_NOT_FOUND", "No encontramos a ese dependiente.");
    if (!(await getAccessLog().hasLookedUp("doctor", doctorId, dep.id))) return bad(res, 403, "NOT_LOOKED_UP", "Abre primero el perfil del paciente (Buscar Paciente).");
    await migrateFlow(req, res, { role: "doctor", id: doctorId }, dep);
  })().catch(next);
});

/** Doctor creates a dependent under a patient. */
dependentsRouter.post("/:id/dependents", requireRoles("doctor"), (req, res, next) => {
  (async () => {
    const doctorId = doctorGate(req, res);
    if (!doctorId) return;
    const guardian = getPatient(String(req.params.id).slice(0, 100));
    if (!guardian || !guardian.active) return bad(res, 404, "PATIENT_NOT_FOUND", "No encontramos a ese paciente.");
    if (guardian.isDependent) return bad(res, 409, "GUARDIAN_IS_DEPENDENT", "Un dependiente no puede tener dependientes.");
    if (guardianError(guardian.id) === "GUARDIAN_NOT_ADULT") return bad(res, 409, "GUARDIAN_NOT_ADULT", "El tutor debe ser un paciente adulto (18 años o más).");
    if (!(await getAccessLog().hasLookedUp("doctor", doctorId, guardian.id))) return bad(res, 403, "NOT_LOOKED_UP", "Abre primero el perfil del paciente (Buscar Paciente).");
    await createFlow(req, res, { role: "doctor", id: doctorId }, guardian.id, doctorId, true);
  })().catch(next);
});

