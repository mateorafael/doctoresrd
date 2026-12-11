/**
 * EMR phase 1 — Buscar Paciente.
 *
 *   POST /patients/lookup { cedula }   doctor | pharmacy | laboratory
 *   GET  /patients/lookup/history      patients this account looked up ("Historial")
 *   POST /patients/unclaimed           doctor creates a "no reclamado" profile (cédula not found)
 *
 * POST (not GET ?cedula=) so the cédula never lands in URLs, proxy/access logs or
 * browser history. Every lookup — found or not — appends an access_logs row
 * BEFORE the answer is sent; if the row can't be written, no data is returned.
 * Patients (and anonymous visitors) can never search or list patients.
 *
 * Gating (consistent with the doctor plan gate):
 *   doctor      active account + active plan (or past_due in grace) + current exequátur verification
 *   pharmacy /  active account + active plan (or past_due in grace) + admin-verified RNC
 *   laboratory  (checked on EVERY request, so record access stops when either lapses
 *               and comes back when fixed)
 */
import { signMediaUrl } from "../services/mediaSigning";
import { Router, type Request, type Response } from "express";
import {
  cedulaCheckDigitOk,
  isFacilityLicenseExpired,
  maskCedula,
  normalizeCedula,
  parseBirthDate,
  type PatientLookupHistoryItem,
} from "@doctoresrd/shared";
import { insuranceAuditDiff, normalizeInsurances } from "@doctoresrd/shared";
import {
  createUnclaimedPatient,
  findPatientByCedula,
  getFacility,
  getPatient,
  newPatientId,
  patientCedulaMasked,
  toPatientLookup,
} from "../data/accountStore";
import { getAccessLog } from "../data/accessLog";
import { getDoctor, hasPaidPlanAt } from "../data/fake";
import { requireRoles } from "../middleware/auth";
import { moduleLogger } from "../observability/logger";
import { facilityHasActivePlan } from "../services/facilityBilling";
import { isFreeMode } from "../services/freeMode";
import { hasExequatur, isVerificationCurrent } from "../services/billingGuards";
import { clientKey, createLimiter, sendRateLimited } from "../services/rateLimit";
import { MAX_MEDIA_BYTES, getMediaStore, publicApiBase, sniffImageMime } from "../services/media";
import { getClientIp, hashClientIp } from "../services/reviewSecurity";

const log = moduleLogger("patient-lookup");

/** Doctor looks up a patient by cédula (exequátur required; every lookup is logged). */
export const patientLookupRouter = Router();

/** Per account: 30 lookups / 10 min. Per IP: 60 / 10 min (several staff behind one NAT). */
export const LOOKUPS_PER_ACCOUNT = 30;
const LOOKUPS_PER_IP = 60;
const LOOKUP_WINDOW_MS = 10 * 60 * 1000;
const lookupAccountLimiter = createLimiter(LOOKUPS_PER_ACCOUNT, LOOKUP_WINDOW_MS, "patientLookup.lookupAccountLimiter");
const lookupIpLimiter = createLimiter(LOOKUPS_PER_IP, LOOKUP_WINDOW_MS, "patientLookup.lookupIpLimiter");
const HISTORY_LIMIT = 50;

const requireLookupRole = requireRoles("doctor", "pharmacy", "laboratory");

const EXEQUATUR_REQUIRED = "EXEQUATUR_REQUIRED";
const EXEQUATUR_REQUIRED_MESSAGE = "Agrega tu número de exequátur en tu Perfil para buscar o crear pacientes.";

type Gate = { ok: true } | { ok: false; status: number; code: string; error: string };

/** May this logged-in actor use Buscar Paciente right now? */
export function lookupGate(role: string, actorId: string, now: Date = new Date()): Gate {
  if (role === "doctor") {
    const doc = getDoctor(actorId);
    if (!doc || doc.active === false) {
      return { ok: false, status: 401, code: "UNAUTHORIZED", error: "Tu sesión ya no es válida. Inicia sesión de nuevo." };
    }
    // Free plan: no plan check (hasPaidPlanAt would only mirror the verification).
    if (!isFreeMode() && !hasPaidPlanAt(doc, now)) {
      return {
        ok: false,
        status: 403,
        code: "PLAN_REQUIRED",
        error: "Necesitas un plan activo para buscar pacientes. Actívalo en tu Perfil.",
      };
    }
    // Current exequátur verification (approved and not past licenseVerifiedUntil).
    if (!isVerificationCurrent(doc, now)) {
      return {
        ok: false,
        status: 403,
        code: "VERIFICATION_REQUIRED",
        error: "Tu exequátur debe estar verificado para buscar pacientes.",
      };
    }
    // No exequátur on file (e.g. approved by admin "Sin exequátur"): no patient lookup,
    // no unclaimed patients, no records — even when verified and published.
    if (!hasExequatur(doc)) {
      return {
        ok: false,
        status: 403,
        code: EXEQUATUR_REQUIRED,
        error: EXEQUATUR_REQUIRED_MESSAGE,
      };
    }
    return { ok: true };
  }
  const f = getFacility(actorId);
  if (!f || !f.active || f.kind !== role) {
    return { ok: false, status: 401, code: "UNAUTHORIZED", error: "Tu sesión ya no es válida. Inicia sesión de nuevo." };
  }
  if (!facilityHasActivePlan(f, now)) {
    return {
      ok: false,
      status: 403,
      code: "PLAN_REQUIRED",
      error: "Necesitas un plan activo para buscar pacientes. Actívalo en tu Perfil.",
    };
  }
  // Admin-approved RNC (checked on every request: revoking stops access at once).
  if (f.verificationStatus !== "verified") {
    return {
      ok: false,
      status: 403,
      code: "VERIFICATION_REQUIRED",
      error:
        f.verificationStatus === "rejected"
          ? "Tu cuenta no fue verificada. Revisa el motivo en tu Perfil y corrige tus datos."
          : "Tu cuenta está en verificación: un administrador revisará tu RNC. Te avisaremos cuando esté lista.",
    };
  }
  // Phase 4: the verification expires (licenseVerifiedUntil) until the admin renews it.
  if (isFacilityLicenseExpired(f, now)) {
    return {
      ok: false,
      status: 403,
      code: "VERIFICATION_EXPIRED",
      error:
        "La verificación de tu habilitación venció. Escríbenos (Reportar problema) con tu habilitación vigente para renovarla.",
    };
  }
  return { ok: true };
}

/** Responds when the doctor may not look up; true if blocked. */
function sendGate(res: Response, gate: Gate): boolean {
  if (gate.ok) return true;
  res.status(gate.status).json({ error: gate.error, code: gate.code });
  return false;
}

/** User-Agent for the audit log. */
function userAgent(req: Request): string | null {
  const ua = req.headers["user-agent"];
  return typeof ua === "string" ? ua : null;
}

/** Looks up a patient by cédula. */
patientLookupRouter.post("/lookup", requireLookupRole, (req, res, next) => {
  (async () => {
    const { sub: actorId, role } = req.auth!;
    if (!sendGate(res, lookupGate(role, actorId))) return;

    const ip = clientKey(req);
    const acct = `${role}:${actorId}`;
    if (lookupAccountLimiter.isLimited(acct) || lookupIpLimiter.isLimited(ip)) {
      const wait = Math.max(lookupAccountLimiter.retryAfterSeconds(acct), lookupIpLimiter.retryAfterSeconds(ip));
      sendRateLimited(res, wait, "Demasiadas búsquedas de pacientes seguidas. Espera unos minutos.");
      return;
    }

    // Re-open from "Historial": by patient id, only for patients this account already looked up.
    const byId = typeof req.body?.patientId === "string" ? req.body.patientId.slice(0, 100) : "";
    const byDependent = typeof req.body?.dependentId === "string" ? req.body.dependentId.slice(0, 100) : "";
    let patient: ReturnType<typeof getPatient>;
    let cedula: string | null = null;
    if (byDependent) {
      // Open a dependent from its guardian's profile: only if this account already looked up the guardian.
      const dep = getPatient(byDependent);
      const guardianId = dep?.isDependent ? dep.guardianPatientId : null;
      if (!dep || !guardianId || !(await getAccessLog().hasLookedUp(role, actorId, guardianId))) {
        res.status(404).json({ error: "No encontramos a ese dependiente.", code: "PATIENT_NOT_FOUND" });
        return;
      }
      patient = dep;
      cedula = dep.cedula;
    } else if (byId) {
      const seen = await getAccessLog().lookupHistory(role, actorId, HISTORY_LIMIT);
      if (!seen.some((r) => r.patientId === byId)) {
        res.status(404).json({ error: "No encontramos ese paciente en tu historial.", code: "PATIENT_NOT_FOUND" });
        return;
      }
      patient = getPatient(byId);
      cedula = patient?.cedula ?? null;
    } else {
      cedula = normalizeCedula(req.body?.cedula);
      if (!cedula) {
        res.status(400).json({ error: "La cédula debe tener 11 dígitos (formato ###-#######-#).", code: "INVALID_CEDULA" });
        return;
      }
      patient = findPatientByCedula(cedula);
    }
    lookupAccountLimiter.record(acct);
    lookupIpLimiter.record(ip);

    const found = Boolean(patient && patient.active);
    try {
      await getAccessLog().append({
        actorType: role,
        actorId,
        patientId: found ? patient!.id : null,
        action: found ? "patient.lookup" : "patient.lookup_miss",
        entity: found ? `patient:${patient!.id}` : null,
        ipHash: hashClientIp(getClientIp(req)),
        userAgent: userAgent(req),
      });
    } catch (err) {
      log.error({ err: { message: (err as Error)?.message }, actor: acct }, "access log write failed; lookup refused");
      res.status(503).json({
        error: "No pudimos registrar la consulta. Intenta de nuevo en unos segundos.",
        code: "ACCESS_LOG_FAILED",
      });
      return;
    }
    // Never the full cédula in logs.
    log.info({ actor: acct, cedula: cedula ? maskCedula(cedula) : null, found, fromHistory: Boolean(byId) }, "patient lookup");
    if (!found) {
      res.status(404).json({ error: "No encontramos un paciente con esa cédula.", code: "PATIENT_NOT_FOUND" });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.json(toPatientLookup(patient!, new Date(), { role, id: actorId }));
  })().catch(next);
});

/* ------------------------------------------------------------------ */
/* Doctor creates a "no reclamado" profile (cédula not found)           */
/* ------------------------------------------------------------------ */

const PHONE_RE = /^[+\d][\d\s().-]{6,24}$/;
/** Per doctor: 20 new profiles / day (typos / abuse brake). */
const CREATES_PER_DOCTOR = 20;
const createPatientLimiter = createLimiter(CREATES_PER_DOCTOR, 24 * 60 * 60 * 1000, "patientLookup.createPatientLimiter");

/**
 * POST /patients/unclaimed { cedula, name, birthDate, phone, photoBase64?, confirmed: true }
 * Doctors only (verified + paying, same gate as Buscar Paciente). The cédula must
 * pass the JCE check digit and not exist yet (unique). Writes TWO access-log rows
 * before creating anything (fail-closed): patient.create (who created it) and
 * patient.lookup (so the doctor can open the new record like any looked-up one).
 */
patientLookupRouter.post("/unclaimed", requireRoles("doctor"), (req, res, next) => {
  (async () => {
    const { sub: doctorId } = req.auth!;
    if (!sendGate(res, lookupGate("doctor", doctorId))) return;
    const b = (req.body ?? {}) as Record<string, unknown>;
    const cedula = normalizeCedula(b.cedula);
    if (!cedula) {
      res.status(400).json({ error: "La cédula debe tener 11 dígitos (formato ###-#######-#).", code: "INVALID_CEDULA" });
      return;
    }
    if (!cedulaCheckDigitOk(cedula)) {
      res.status(400).json({
        error: "Esa cédula no es válida (el dígito verificador no coincide). Revísala con el documento del paciente.",
        code: "INVALID_CEDULA_CHECK_DIGIT",
      });
      return;
    }
    const name = typeof b.name === "string" ? b.name.trim().replace(/\s+/g, " ") : "";
    if (name.length < 3 || name.length > 120) {
      res.status(400).json({ error: "Escribe el nombre completo del paciente (3 a 120 caracteres).", code: "INVALID_NAME" });
      return;
    }
    const birthDate = parseBirthDate(b.birthDate);
    if (!birthDate || birthDate === "invalid") {
      res.status(400).json({ error: "Escribe la fecha de nacimiento del paciente.", code: "INVALID_BIRTH_DATE" });
      return;
    }
    // Phone is one of the basics (required): it's how the practice reaches the patient
    // before they claim the profile. It plays no part in the claim itself.
    const phone = typeof b.phone === "string" ? b.phone.trim() : "";
    if (!phone) {
      res.status(400).json({ error: "Escribe el teléfono del paciente.", code: "PHONE_REQUIRED" });
      return;
    }
    if (phone.length > 25 || !PHONE_RE.test(phone)) {
      res.status(400).json({ error: "El teléfono no es válido.", code: "INVALID_PHONE" });
      return;
    }
    // Optional photo: same rules as every other upload (≤ 5 MB, JPG / PNG / WebP by
    // magic bytes — the declared type is ignored). Checked before anything is written.
    let photo: { buf: Buffer; mime: string } | null = null;
    if (b.photoBase64 !== undefined && b.photoBase64 !== null && b.photoBase64 !== "") {
      const buf = typeof b.photoBase64 === "string" ? Buffer.from(b.photoBase64.replace(/^data:[^;]+;base64,/, ""), "base64") : Buffer.alloc(0);
      if (!buf.length || buf.length > MAX_MEDIA_BYTES) {
        res.status(400).json({ error: "Foto inválida o mayor de 5 MB.", code: "PHOTO_TOO_LARGE" });
        return;
      }
      const mime = sniffImageMime(buf);
      if (!mime) {
        res.status(400).json({ error: "Formato de imagen no permitido: sube una foto JPG, PNG o WebP.", code: "UNSUPPORTED_IMAGE_TYPE" });
        return;
      }
      photo = { buf, mime };
    }
    const ins = normalizeInsurances(b.insurances);
    if (!ins.ok) {
      res.status(400).json({ error: ins.message, code: ins.code, index: ins.index });
      return;
    }
    if (b.confirmed !== true) {
      res.status(400).json({ error: "Confirma el nombre y la fecha de nacimiento con el paciente antes de guardar.", code: "CONFIRMATION_REQUIRED" });
      return;
    }
    if (findPatientByCedula(cedula)) {
      res.status(409).json({ error: "Ya existe un perfil con esa cédula. Búscalo en Buscar Paciente.", code: "CEDULA_TAKEN" });
      return;
    }
    if (createPatientLimiter.isLimited(doctorId)) {
      sendRateLimited(res, createPatientLimiter.retryAfterSeconds(doctorId), "Creaste muchos perfiles hoy. Inténtalo mañana o escríbenos.");
      return;
    }
    const id = newPatientId();
    const base = { actorType: "doctor" as const, actorId: doctorId, patientId: id, entity: `patient:${id}`, ipHash: hashClientIp(getClientIp(req)), userAgent: userAgent(req) };
    try {
      await getAccessLog().append({
        ...base,
        action: "patient.create",
        ...(ins.value.length ? { entity: `patient:${id} ${insuranceAuditDiff([], ins.value)}` } : {}),
      });
      await getAccessLog().append({ ...base, action: "patient.lookup" });
    } catch (err) {
      log.error({ err: { message: (err as Error)?.message }, actor: `doctor:${doctorId}` }, "access log write failed; patient not created");
      res.status(503).json({ error: "No pudimos registrar la creación. Intenta de nuevo en unos segundos.", code: "ACCESS_LOG_FAILED" });
      return;
    }
    let photoUrl: string | null = null;
    if (photo) {
      const saved = await getMediaStore().save({
        doctorId: id,
        ownerType: "patient",
        kind: "photo",
        mimeType: photo.mime,
        data: photo.buf,
        baseUrl: publicApiBase(req),
      });
      photoUrl = saved.url;
    }
    let p;
    try {
      p = createUnclaimedPatient({ id, cedula, name, birthDate, phone, photoUrl, doctorId });
      if (ins.value.length) p.insurances = ins.value;
    } catch (err) {
      if ((err as { code?: string }).code === "CEDULA_TAKEN") {
        res.status(409).json({ error: "Ya existe un perfil con esa cédula. Búscalo en Buscar Paciente.", code: "CEDULA_TAKEN" });
        return;
      }
      throw err;
    }
    createPatientLimiter.record(doctorId);
    log.info({ actor: `doctor:${doctorId}`, cedula: maskCedula(cedula), patient: p.id }, "unclaimed patient created");
    res.setHeader("Cache-Control", "no-store");
    res.status(201).json(toPatientLookup(p, new Date(), { role: "doctor", id: doctorId }));
  })().catch(next);
});

/** The doctor's recent lookups. */
patientLookupRouter.get("/lookup/history", requireLookupRole, (req, res, next) => {
  (async () => {
    const { sub: actorId, role } = req.auth!;
    // History is available even without a plan (it only lists names they already saw).
    const rows = await getAccessLog().lookupHistory(role, actorId, HISTORY_LIMIT);
    const items: PatientLookupHistoryItem[] = [];
    for (const r of rows) {
      const p = getPatient(r.patientId);
      if (!p) continue;
      items.push({
        patientId: p.id,
        name: p.name,
        cedulaMasked: patientCedulaMasked(p),
        photoUrl: signMediaUrl(p.photoUrl),
        lastViewedAt: r.lastViewedAt,
        views: r.views,
      });
    }
    res.setHeader("Cache-Control", "no-store");
    res.json(items);
  })().catch(next);
});
