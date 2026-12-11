/**
 * EMR phase 1 — patient, pharmacy and laboratory accounts.
 *
 *   POST /auth/patient/register | login | password-reset
 *   POST /auth/:kind/register | login | password-reset      (kind = pharmacy | laboratory)
 *   GET/PATCH /patients/me, POST /patients/me/photo          (patient only)
 *   GET/PATCH /facilities/me, POST /facilities/me/photo,
 *   GET /facilities/me/billing, POST /facilities/me/billing/checkout | cancel
 *
 * Doctor auth (routes/auth.ts) is untouched; the same lockout, password policy
 * and reset-token rules are reused here.
 */
import { signMediaUrl } from "../services/mediaSigning";
import { checkTermsAccepted, stampTerms } from "../services/terms";
import bcrypt from "bcryptjs";
import { Router, type Request, type Response } from "express";
import { getPrimaryFrontendUrl } from "../config/origins";
import {
  checkPasswordPolicy,
  isFacilityKind,
  maskCedula,
  normalizeCedula,
  normalizeRecoveryCode,
  normalizeRnc,
  type ClaimCodeCheck,
  isMigratableAge,
  parseBirthDate,
  type AccountAuthResponse,
  type FacilityKind,
} from "@doctoresrd/shared";
import { insuranceAuditDiff, normalizeInsurances } from "@doctoresrd/shared";
import {
  checkRecoveryCode,
  consumeAccountPasswordReset,
  findPatientByCedula,
  isPatientClaimed,
  patientSessionVersion,
  type RecoveryCodeState,
  findFacilityByEmail,
  findPatientByEmail,
  getFacility,
  getPatient,
  markFacilityForReview,
  registerFacility,
  registerPatient,
  toFacilitySelf,
  toPatientSelf,
  type FacilityRecord,
  type PatientRecord,
  facilitySessionVersion,
} from "../data/accountStore";
import { ClaimReservationError, completePatientClaim, releasePatientClaim, reservePatientClaim } from "../services/patientClaim";
import { hashPassword, verifyPassword } from "../data/authStore";
import { getAccessLog } from "../data/accessLog";
import { moduleLogger } from "../observability/logger";
import { clientKey, createLimiter, sendRateLimited } from "../services/rateLimit";
import { requireFacilityAuth, requirePatientAuth, signToken } from "../middleware/auth";
import { recordEvent } from "../observability/events";
import { getRecordStore } from "../data/recordStore";
import { getClientIp, hashClientIp } from "../services/reviewSecurity";
import { maskEmail } from "../observability/redact";
import { MAX_MEDIA_BYTES, getMediaStore, publicApiBase, sniffImageMime } from "../services/media";
import {
  fakeFacilityCancel,
  getFacilityBillingStatus,
  startFacilityCheckout,
} from "../services/facilityBilling";
import { getBillingMode } from "../services/billing";
import { safeReturnUrl } from "./billing";
import {
  EMAIL_RE,
  accountKey,
  loginBlocked,
  noteLoginFailure,
  passwordResetLimiter,
  recordLoginFailed,
  registerLimiter,
} from "./auth";

const log = moduleLogger("accounts");

/** Patient and pharmacy/laboratory signup, login and reset. */
export const accountAuthRouter = Router();
/** Patient self-service routes. */
export const patientsRouter = Router();
/** Pharmacy and laboratory self-service routes. */
export const facilitiesRouter = Router();

/** Spends the same bcrypt time when the account doesn't exist (no user enumeration by timing). */
const DUMMY_HASH = bcrypt.hashSync("doctoresrd-no-such-account", 10);

/** Trimmed string up to max chars, or null. */
function str(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t && t.length <= max ? t : null;
}

/** Optional string: null when empty, "invalid" when too long or not a string. */
function optionalStr(v: unknown, max: number): string | null | "invalid" {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string") return "invalid";
  const t = v.trim();
  if (!t) return null;
  return t.length <= max ? t : "invalid";
}

const PHONE_RE = /^[+\d][\d\s().-]{6,24}$/;
const RNC_ERROR = "Escribe el RNC: 9 dígitos (empresa, ej. 1-01-12345-6) o tu cédula de 11 dígitos si eres persona física.";

type FacilityIds = { rnc?: string; registroMercantil?: string | null; licenseNumber?: string | null };

/**
 * RNC and habilitación de Salud Pública (MISPAS) are REQUIRED (format only; the
 * admin checks DGII / MISPAS); Registro Mercantil is optional. At sign-up
 * (`signup`) the required ones must be present; on PATCH only fields present in
 * the body are returned, and the required ones can't be cleared.
 * Sends 400 and returns null when invalid.
 */
function parseFacilityIds(res: Response, b: Record<string, unknown>, signup: boolean): FacilityIds | null {
  const out: FacilityIds = {};
  if (signup || "rnc" in b) {
    const rnc = normalizeRnc(b.rnc);
    if (!rnc) {
      bad(res, "INVALID_RNC", RNC_ERROR);
      return null;
    }
    out.rnc = rnc;
  }
  if ("registroMercantil" in b) {
    const v = optionalStr(b.registroMercantil, 40);
    if (v === "invalid" || (v && !/^[A-Za-z0-9][A-Za-z0-9 ./-]{1,39}$/.test(v))) {
      bad(res, "INVALID_REGISTRO_MERCANTIL", "El número de Registro Mercantil no es válido.");
      return null;
    }
    out.registroMercantil = v;
  }
  if (signup || "licenseNumber" in b) {
    const v = optionalStr(b.licenseNumber, 60);
    if (!v) {
      bad(res, "LICENSE_REQUIRED", "Escribe el número de habilitación de Salud Pública (MISPAS) del establecimiento.");
      return null;
    }
    if (v === "invalid" || !/^[A-Za-z0-9][A-Za-z0-9 ./-]{1,59}$/.test(v)) {
      bad(res, "INVALID_LICENSE", "El número de habilitación de Salud Pública no es válido.");
      return null;
    }
    out.licenseNumber = v;
  }
  return out;
}

/** 400 response. */
function bad(res: Response, code: string, error: string): void {
  res.status(400).json({ error, code });
}

/** Validates email and password, responding 400 when invalid. */
function validateEmailPassword(res: Response, email: unknown, password: unknown): email is string {
  if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
    bad(res, "MISSING_FIELDS", "Correo y contraseña son obligatorios.");
    return false;
  }
  if (email.length > 254 || !EMAIL_RE.test(email.trim())) {
    bad(res, "INVALID_EMAIL", "El correo no es válido.");
    return false;
  }
  const policy = checkPasswordPolicy(password, email);
  if (!policy.ok) {
    res.status(400).json({ error: policy.message, code: "WEAK_PASSWORD", reason: policy.code });
    return false;
  }
  return true;
}

/** Login/signup response for a patient. */
function patientAuthBody(p: PatientRecord): AccountAuthResponse {
  return {
    token: signToken({ sub: p.id, role: "patient", email: p.email ?? "", sv: patientSessionVersion(p) }),
    role: "patient",
    patient: toPatientSelf(p),
  };
}

/** Login/signup response for a pharmacy or laboratory. */
function facilityAuthBody(f: FacilityRecord): AccountAuthResponse {
  return { token: signToken({ sub: f.id, role: f.kind, email: f.email, sv: facilitySessionVersion(f) }), role: f.kind, facility: toFacilitySelf(f) };
}

/* ------------------------------------------------------------------ */
/* Patients: sign-up / login / reset                                    */
/* ------------------------------------------------------------------ */

accountAuthRouter.post("/patient/register", registerLimiter, async (req, res) => {
  const b = req.body ?? {};
  if (!validateEmailPassword(res, b.email, b.password)) return;
  const name = str(b.name, 120);
  if (!name) return bad(res, "INVALID_NAME", "Escribe tu nombre completo (máximo 120 caracteres).");
  const cedula = normalizeCedula(b.cedula);
  if (!cedula) return bad(res, "INVALID_CEDULA", "La cédula debe tener 11 dígitos (formato ###-#######-#).");
  const phone = optionalStr(b.phone, 25);
  if (phone === "invalid" || (phone && !PHONE_RE.test(phone))) return bad(res, "INVALID_PHONE", "El teléfono no es válido.");
  const birthDate = parseBirthDate(b.birthDate);
  if (birthDate === "invalid") return bad(res, "INVALID_BIRTH_DATE", "La fecha de nacimiento no es válida.");
  if (!checkTermsAccepted(b, res)) return;
  try {
    const p = await registerPatient({ email: b.email, cedula, password: b.password, name, phone, birthDate });
    stampTerms(p);
    res.status(201).json(patientAuthBody(p));
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "EMAIL_TAKEN") {
      res.status(409).json({ error: "Ya existe una cuenta de paciente con ese correo.", code });
      return;
    }
    if (code === "CEDULA_TAKEN") {
      // Never more than this (claimed or not, by whom…): the next step asks for the code.
      res.status(409).json({ error: CEDULA_HAS_PROFILE, code });
      return;
    }
    throw err;
  }
});

/** Patient login. */
accountAuthRouter.post("/patient/login", async (req, res) => {
  const { email, password } = req.body ?? {};
  if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
    return bad(res, "MISSING_FIELDS", "Correo y contraseña son obligatorios.");
  }
  const acct = accountKey("patient", email);
  if (loginBlocked(req, res, acct)) return;
  const p = findPatientByEmail(email);
  const ok = await verifyPassword(password.slice(0, 256), p?.passwordHash || DUMMY_HASH);
  if (!p || !ok || !p.active || !isPatientClaimed(p)) {
    noteLoginFailure(req, acct);
    recordLoginFailed(req, "patient", email, p ? "wrong_password" : "unknown_email");
    res.status(401).json({ error: "Correo o contraseña incorrectos.", code: "INVALID_CREDENTIALS" });
    return;
  }
  res.json(patientAuthBody(p));
});

/** Resets a password with a reset token. */
async function handleAccountReset(req: Request, res: Response, accountType: "patient" | "facility"): Promise<void> {
  const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
  const password = req.body?.password;
  if (!token || token.length > 200 || typeof password !== "string") {
    return bad(res, "MISSING_FIELDS", "token and password are required");
  }
  const policy = checkPasswordPolicy(password);
  if (!policy.ok) {
    res.status(400).json({ error: policy.message, code: "WEAK_PASSWORD", reason: policy.code });
    return;
  }
  try {
    const id = await consumeAccountPasswordReset(accountType, token, password);
    recordEvent({
      type: "auth.password_reset",
      summary: `Una cuenta de ${accountType === "patient" ? "paciente" : "farmacia/laboratorio"} restableció su contraseña`,
      details: { accountType, accountId: id },
    });
    res.json({ ok: true });
  } catch (err) {
    if ((err as { code?: string }).code === "INVALID_RESET_TOKEN") {
      res.status(400).json({
        error: "El enlace para restablecer la contraseña no es válido o ya expiró. Pide uno nuevo.",
        code: "INVALID_RESET_TOKEN",
      });
      return;
    }
    throw err;
  }
}

/* ------------------------------------------------------------------ */
/* Claim (doctor-created profile) / recovery (claimed) with a code      */
/* ------------------------------------------------------------------ */

const CEDULA_HAS_PROFILE = "Esta cédula ya tiene un perfil.";
const INVALID_CODE = "El código no es válido o ya venció. Pide uno nuevo a tu médico.";
/** Failed code attempts: 5 per cédula and 20 per IP in 15 min, then locked until the window passes. */
export const CLAIM_FAILS_PER_CEDULA = 5;
const CLAIM_FAILS_PER_IP = 20;
const CLAIM_WINDOW_MS = 15 * 60 * 1000;
const claimCedulaLimiter = createLimiter(CLAIM_FAILS_PER_CEDULA, CLAIM_WINDOW_MS, "accounts.claimCedulaLimiter");
const claimIpLimiter = createLimiter(CLAIM_FAILS_PER_IP, CLAIM_WINDOW_MS, "accounts.claimIpLimiter");

type ClaimInput = { cedula: string; code: string; p: PatientRecord | undefined; cedulaKey: string; ip: string };

/**
 * Shared by /claim/verify and /claim: validates the cédula + code (lockout per
 * cédula and per IP; every miss counts, also for unknown cédulas). Sends the
 * error and returns null, or the matched patient + code state.
 */
async function checkClaimCode(req: Request, res: Response): Promise<(ClaimInput & { state: RecoveryCodeState; p: PatientRecord }) | null> {
  const b = req.body ?? {};
  const cedula = normalizeCedula(b.cedula);
  if (!cedula) {
    bad(res, "INVALID_CEDULA", "La cédula debe tener 11 dígitos (formato ###-#######-#).");
    return null;
  }
  const ip = clientKey(req);
  const cedulaKey = hashClientIp(`cedula:${cedula}`);
  if (claimCedulaLimiter.isLimited(cedulaKey) || claimIpLimiter.isLimited(ip)) {
    const wait = Math.max(claimCedulaLimiter.retryAfterSeconds(cedulaKey), claimIpLimiter.retryAfterSeconds(ip));
    recordEvent({ type: "auth.claim_locked", level: "warn", summary: "Intentos de código de recuperación bloqueados", details: { cedula: maskCedula(cedula) } });
    sendRateLimited(res, wait, "Demasiados intentos con el código. Espera unos minutos e inténtalo de nuevo.");
    return null;
  }
  const code = normalizeRecoveryCode(b.code);
  const found = findPatientByCedula(cedula);
  // Birthday alone never removes a guardian: an explicit adult handoff must have started.
  const p = found && (!found.isDependent || (found.dependentHandoffAt && isMigratableAge(found.birthDate))) ? found : undefined;
  const state = await checkRecoveryCode(p, code ?? "INVALID");
  if (!code || !state || !p) {
    claimCedulaLimiter.record(cedulaKey);
    claimIpLimiter.record(ip);
    res.status(400).json({ error: INVALID_CODE, code: "INVALID_CLAIM_CODE" });
    return null;
  }
  return { cedula, code, p, state, cedulaKey, ip };
}

/** Sends the right error for a failed claim-code check; true if handled. */
function claimFailure(res: Response, err: unknown): boolean {
  if (!(err instanceof ClaimReservationError)) return false;
  const reserved = err.code === "CLAIM_RESERVED", emailTaken = err.code === "EMAIL_TAKEN";
  res.status(reserved || emailTaken ? 409 : 400).json({ code: err.code, error: reserved
    ? "Este código ya se está usando. Termina el proceso abierto o espera 15 minutos y vuelve a intentarlo."
    : emailTaken ? "Ya existe una cuenta de paciente con ese correo." : INVALID_CODE });
  return true;
}

/** Step 2 reserves the code for this flow and returns an opaque, short-lived ownership proof. */
accountAuthRouter.post("/patient/claim/verify", (req, res, next) => {
  (async () => {
    const ok = await checkClaimCode(req, res);
    if (!ok) return;
    let reservation;
    try { reservation = await reservePatientClaim(ok.p, ok.state, typeof req.body.reservationToken === "string" ? req.body.reservationToken : undefined); }
    catch (err) { if (claimFailure(res, err)) return; throw err; }
    const body: ClaimCodeCheck = { ok: true, purpose: isPatientClaimed(ok.p) ? "recovery" : "claim", reservationToken: reservation.token, expiresAt: reservation.expiresAt };
    res.setHeader("Cache-Control", "no-store");
    res.json(body);
  })().catch(next);
});

/** A form may release only its own reservation; unknown proofs deliberately look identical. */
accountAuthRouter.post("/patient/claim/release", (req, res, next) => {
  (async () => {
    const token = typeof req.body?.reservationToken === "string" ? req.body.reservationToken : "";
    const cedula = normalizeCedula(req.body?.cedula);
    if (cedula && /^[a-f0-9]{64}$/.test(token)) {
      const p = findPatientByCedula(cedula);
      if (p) await releasePatientClaim(p.id, token);
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({ ok: true });
  })().catch(next);
});

/**
 * Step 3: cédula + code + email + password → the existing profile (records kept)
 * gets this login. Claim of a "no reclamado" profile, or recovery of a claimed
 * one (old email replaced, every older session revoked). Logged fail-closed.
 */
accountAuthRouter.post("/patient/claim", (req, res, next) => {
  (async () => {
    const b = req.body ?? {};
    if (!validateEmailPassword(res, b.email, b.password)) return;
    // Claiming a doctor-created profile creates the login: the terms are accepted here.
    if (!checkTermsAccepted(b, res)) return;
    const ok = await checkClaimCode(req, res);
    if (!ok) return;
    const { p, state } = ok;
    const email = String(b.email).trim().toLowerCase();
    const other = findPatientByEmail(email);
    if (other && other.id !== p.id) {
      res.status(409).json({ error: "Ya existe una cuenta de paciente con ese correo.", code: "EMAIL_TAKEN" });
      return;
    }
    let reservation;
    try { reservation = await reservePatientClaim(p, state, typeof b.reservationToken === "string" ? b.reservationToken : undefined); }
    catch (err) { if (claimFailure(res, err)) return; throw err; }
    const implicitReservation = !b.reservationToken;
    let committed = false;
    let claimed: Awaited<ReturnType<typeof completePatientClaim>>;
    try {
      const passwordHash = await hashPassword(String(b.password));
      const again = findPatientByEmail(email);
      if (again && again.id !== p.id) {
        res.status(409).json({ error: "Ya existe una cuenta de paciente con ese correo.", code: "EMAIL_TAKEN" });
        return;
      }
      const purpose = isPatientClaimed(p) ? "recovery" : "claim";
      try {
        await getAccessLog().append({
          actorType: "patient", actorId: p.id, patientId: p.id,
          action: purpose === "claim" ? "patient.claim" : "patient.recover", entity: `patient:${p.id}`,
          ipHash: hashClientIp(getClientIp(req)), userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : null,
        });
      } catch (err) {
        log.error({ err: { message: (err as Error)?.message }, patient: p.id }, "claim not logged; refused");
        res.status(503).json({ error: "No pudimos registrar el cambio. Intenta de nuevo en unos segundos.", code: "ACCESS_LOG_FAILED" });
        return;
      }
      claimed = await completePatientClaim(p, state, reservation.token, email, passwordHash);
      committed = true;
    } catch (err) {
      if (claimFailure(res, err)) return;
      throw err;
    } finally {
      // Legacy one-step clients never received a proof; a failed attempt must not strand their code.
      if (!committed && implicitReservation) await releasePatientClaim(p.id, reservation.token);
    }
    const { purpose, patient } = claimed;
    recordEvent({
      type: purpose === "claim" ? "auth.account_claimed" : "auth.account_recovered",
      summary: purpose === "claim" ? "Un paciente reclamó el perfil creado por su médico" : "Un paciente recuperó su cuenta con un código",
      details: { patientId: p.id, email: maskEmail(email) },
    });
    res.status(purpose === "claim" ? 201 : 200).json({ ...patientAuthBody(patient), purpose });
  })().catch(next);
});

/** Patient password reset. */
accountAuthRouter.post("/patient/password-reset", passwordResetLimiter, (req, res, next) => {
  handleAccountReset(req, res, "patient").catch(next);
});

/* ------------------------------------------------------------------ */
/* Pharmacies / laboratories: sign-up / login / reset                   */
/* ------------------------------------------------------------------ */

function kindParam(req: Request, res: Response): FacilityKind | null {
  const k = req.params.kind;
  if (!isFacilityKind(k)) {
    res.status(404).json({ error: "Not found", code: "NOT_FOUND" });
    return null;
  }
  return k;
}

/** Pharmacy/laboratory signup. */
accountAuthRouter.post("/:kind(pharmacy|laboratory)/register", registerLimiter, async (req, res) => {
  const kind = kindParam(req, res);
  if (!kind) return;
  const b = req.body ?? {};
  if (!validateEmailPassword(res, b.email, b.password)) return;
  const name = str(b.name, 120);
  if (!name) return bad(res, "INVALID_NAME", "Escribe el nombre de la sucursal (máximo 120 caracteres).");
  const address = str(b.address, 300);
  if (!address) return bad(res, "INVALID_ADDRESS", "Escribe la dirección de la sucursal.");
  const phone = str(b.phone, 25);
  if (!phone || !PHONE_RE.test(phone)) return bad(res, "INVALID_PHONE", "Escribe un teléfono válido.");
  const city = optionalStr(b.city, 120);
  if (city === "invalid") return bad(res, "INVALID_CITY", "La ciudad o sector no es válido.");
  const ids = parseFacilityIds(res, b, true);
  if (!ids) return;
  if (!checkTermsAccepted(b, res)) return;
  try {
    const f = await registerFacility({
      kind,
      email: b.email,
      password: b.password,
      name,
      address,
      city,
      phone,
      rnc: ids.rnc!,
      registroMercantil: ids.registroMercantil ?? null,
      licenseNumber: ids.licenseNumber!,
    });
    stampTerms(f);
    res.status(201).json(facilityAuthBody(f));
  } catch (err) {
    if ((err as { code?: string }).code === "EMAIL_TAKEN") {
      res.status(409).json({
        error: `Ya existe una cuenta de ${kind === "pharmacy" ? "farmacia" : "laboratorio"} con ese correo. Cada sucursal necesita su propio correo.`,
        code: "EMAIL_TAKEN",
      });
      return;
    }
    throw err;
  }
});

/** Pharmacy/laboratory login. */
accountAuthRouter.post("/:kind(pharmacy|laboratory)/login", async (req, res) => {
  const kind = kindParam(req, res);
  if (!kind) return;
  const { email, password } = req.body ?? {};
  if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
    return bad(res, "MISSING_FIELDS", "Correo y contraseña son obligatorios.");
  }
  const acct = accountKey(kind, email);
  if (loginBlocked(req, res, acct)) return;
  const f = findFacilityByEmail(kind, email);
  const ok = await verifyPassword(password.slice(0, 256), f?.passwordHash || DUMMY_HASH);
  if (!f || !ok || !f.active) {
    noteLoginFailure(req, acct);
    recordLoginFailed(req, kind, email, f ? "wrong_password" : "unknown_email");
    res.status(401).json({ error: "Correo o contraseña incorrectos.", code: "INVALID_CREDENTIALS" });
    return;
  }
  res.json(facilityAuthBody(f));
});

/** Pharmacy/laboratory password reset. */
accountAuthRouter.post("/:kind(pharmacy|laboratory)/password-reset", passwordResetLimiter, (req, res, next) => {
  handleAccountReset(req, res, "facility").catch(next);
});

/* ------------------------------------------------------------------ */
/* Photo upload (shared)                                                */
/* ------------------------------------------------------------------ */

async function savePhoto(
  req: Request,
  res: Response,
  ownerType: "patient" | "facility",
  ownerId: string
): Promise<string | null> {
  const { dataBase64 } = req.body ?? {};
  if (!dataBase64 || typeof dataBase64 !== "string") {
    bad(res, "PHOTO_REQUIRED", "Debes subir una foto");
    return null;
  }
  const buf = Buffer.from(String(dataBase64).replace(/^data:[^;]+;base64,/, ""), "base64");
  if (!buf.length || buf.length > MAX_MEDIA_BYTES) {
    bad(res, "PHOTO_TOO_LARGE", "Foto inválida o mayor de 5 MB");
    return null;
  }
  const sniffed = sniffImageMime(buf);
  if (!sniffed) {
    bad(res, "UNSUPPORTED_IMAGE_TYPE", "Formato de imagen no permitido: sube una foto JPG, PNG o WebP.");
    return null;
  }
  const saved = await getMediaStore().save({
    doctorId: ownerId,
    ownerType,
    kind: "photo",
    mimeType: sniffed,
    data: buf,
    baseUrl: publicApiBase(req),
  });
  return saved.url;
}

/* ------------------------------------------------------------------ */
/* /patients/me                                                         */
/* ------------------------------------------------------------------ */

function currentPatient(req: Request, res: Response): PatientRecord | null {
  const p = getPatient(req.auth!.sub);
  if (!p || !p.active) {
    res.status(401).json({ error: "Tu sesión ya no es válida. Inicia sesión de nuevo.", code: "UNAUTHORIZED" });
    return null;
  }
  return p;
}

/** Patient profile. */
patientsRouter.get("/me", requirePatientAuth, (req, res) => {
  const p = currentPatient(req, res);
  if (p) res.json(toPatientSelf(p));
});

/**
 * Patients may change their contact phone (and photo, below). Name, cédula, birth
 * date and the medical bio are identity / clinical data: support or a doctor
 * changes those (phase 2).
 */
patientsRouter.patch("/me", requirePatientAuth, (req, res) => {
  const p = currentPatient(req, res);
  if (!p) return;
  const b = req.body ?? {};
  const forbidden = ["name", "cedula", "email", "birthDate", "bloodType", "medicalConditions", "allergies", "continuousMedications"].filter((k) => k in b);
  if (forbidden.length) {
    res.status(403).json({
      error: "Solo puedes cambiar tu foto y tu teléfono. Para corregir otros datos, usa Reportar problema.",
      code: "FIELD_NOT_EDITABLE",
      fields: forbidden,
    });
    return;
  }
  if ("phone" in b) {
    const phone = optionalStr(b.phone, 25);
    if (phone === "invalid" || (phone && !PHONE_RE.test(phone))) return bad(res, "INVALID_PHONE", "El teléfono no es válido.");
    p.phone = phone;
  }
  res.json(toPatientSelf(p));
});

/**
 * PUT /patients/me/insurance { insurances: [...] } — the patient keeps their own seguro médico
 * (principal + secundario). Logged (actor = patient; old → new, policy number masked).
 */
patientsRouter.put("/me/insurance", requirePatientAuth, (req, res, next) => {
  (async () => {
    const p = currentPatient(req, res);
    if (!p) return;
    const b = req.body ?? {};
    if (!("insurances" in b)) return bad(res, "NOTHING_TO_UPDATE", "No hay cambios.");
    const ins = normalizeInsurances(b.insurances);
    if (!ins.ok) return bad(res, ins.code, ins.message);
    const diff = insuranceAuditDiff(p.insurances ?? [], ins.value);
    if (diff !== "insurance sin cambios") {
      try {
        await getAccessLog().append({
          actorType: "patient",
          actorId: p.id,
          patientId: p.id,
          action: "patient.insurance_update",
          entity: `patient:${p.id} ${diff}`,
          ipHash: hashClientIp(getClientIp(req)),
          userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : null,
        });
      } catch {
        res.status(503).json({ error: "No pudimos registrar el cambio. Intenta de nuevo en unos segundos.", code: "ACCESS_LOG_FAILED" });
        return;
      }
      p.insurances = ins.value;
    }
    res.setHeader("Cache-Control", "no-store");
    res.json(toPatientSelf(p));
  })().catch(next);
});

/** Patient photo upload. */
patientsRouter.post("/me/photo", requirePatientAuth, (req, res, next) => {
  (async () => {
    const p = currentPatient(req, res);
    if (!p) return;
    const url = await savePhoto(req, res, "patient", p.id);
    if (!url) return;
    p.photoUrl = url;
    res.json({ photoUrl: signMediaUrl(url) });
  })().catch(next);
});

/* ------------------------------------------------------------------ */
/* /facilities/me                                                       */
/* ------------------------------------------------------------------ */

function currentFacility(req: Request, res: Response): FacilityRecord | null {
  const f = getFacility(req.auth!.sub);
  if (!f || !f.active || f.kind !== req.auth!.role) {
    res.status(401).json({ error: "Tu sesión ya no es válida. Inicia sesión de nuevo.", code: "UNAUTHORIZED" });
    return null;
  }
  return f;
}

/** Facility profile. */
facilitiesRouter.get("/me", requireFacilityAuth, (req, res) => {
  const f = currentFacility(req, res);
  if (f) res.json({ ...toFacilitySelf(f), billing: getFacilityBillingStatus(f) });
});

/** Edits the facility profile. */
facilitiesRouter.patch("/me", requireFacilityAuth, (req, res) => {
  const f = currentFacility(req, res);
  if (!f) return;
  const b = req.body ?? {};
  if ("name" in b) {
    const v = str(b.name, 120);
    if (!v) return bad(res, "INVALID_NAME", "Escribe el nombre de la sucursal (máximo 120 caracteres).");
    f.name = v;
  }
  if ("address" in b) {
    const v = str(b.address, 300);
    if (!v) return bad(res, "INVALID_ADDRESS", "Escribe la dirección de la sucursal.");
    f.address = v;
  }
  if ("phone" in b) {
    const v = str(b.phone, 25);
    if (!v || !PHONE_RE.test(v)) return bad(res, "INVALID_PHONE", "Escribe un teléfono válido.");
    f.phone = v;
  }
  if ("city" in b) {
    const v = optionalStr(b.city, 120);
    if (v === "invalid") return bad(res, "INVALID_CITY", "La ciudad o sector no es válido.");
    f.city = v;
  }
  // Changing what the admin verified sends the account back to review.
  const ids = parseFacilityIds(res, b, false);
  if (!ids) return;
  let changed = false;
  if (ids.rnc !== undefined && ids.rnc !== f.rnc) {
    f.rnc = ids.rnc;
    changed = true;
  }
  if (ids.registroMercantil !== undefined && ids.registroMercantil !== f.registroMercantil) {
    f.registroMercantil = ids.registroMercantil;
    changed = true;
  }
  if (ids.licenseNumber !== undefined && ids.licenseNumber !== f.licenseNumber) {
    f.licenseNumber = ids.licenseNumber;
    changed = true;
  }
  if (changed) markFacilityForReview(f);
  res.json({ ...toFacilitySelf(f), billing: getFacilityBillingStatus(f) });
});

/** Facility photo upload. */
facilitiesRouter.post("/me/photo", requireFacilityAuth, (req, res, next) => {
  (async () => {
    const f = currentFacility(req, res);
    if (!f) return;
    const url = await savePhoto(req, res, "facility", f.id);
    if (!url) return;
    f.photoUrl = url;
    res.json({ photoUrl: url });
  })().catch(next);
});

/** Facility subscription state. */
facilitiesRouter.get("/me/billing", requireFacilityAuth, (req, res) => {
  const f = currentFacility(req, res);
  if (f) res.json(getFacilityBillingStatus(f));
});

/** Starts the facility checkout. */
facilitiesRouter.post("/me/billing/checkout", requireFacilityAuth, (req, res, next) => {
  (async () => {
    const f = currentFacility(req, res);
    if (!f) return;
    const path = f.kind === "laboratory" ? "/laboratorio" : "/farmacia";
    const front = getPrimaryFrontendUrl().replace(/\/$/, "");
    const successUrl = safeReturnUrl(req.body?.successUrl, `${front}${path}?billing=success`);
    const cancelUrl = safeReturnUrl(req.body?.cancelUrl, `${front}${path}?billing=cancel`);
    try {
      res.json(await startFacilityCheckout(f.id, successUrl, cancelUrl));
    } catch (err) {
      const e = err as { code?: string; status?: number; message?: string };
      if (e.status === 409) {
        res.status(409).json({ error: e.message, code: e.code });
        return;
      }
      if (e.code === "STRIPE_NOT_CONFIGURED") {
        res.status(503).json({ error: "Los pagos no están disponibles en este momento.", code: e.code });
        return;
      }
      throw err;
    }
  })().catch(next);
});

/** Cancels the facility subscription. */
facilitiesRouter.post("/me/billing/cancel", requireFacilityAuth, (req, res) => {
  const f = currentFacility(req, res);
  if (!f) return;
  if (getBillingMode() !== "fake") {
    // Stripe: cancel from the Stripe customer portal (phase 2 wires the portal link).
    res.status(501).json({ error: "Para cancelar, escríbenos desde Reportar problema.", code: "NOT_IMPLEMENTED" });
    return;
  }
  try {
    res.json(fakeFacilityCancel(f.id));
  } catch (err) {
    const e = err as { code?: string; status?: number; message?: string };
    if (e.status === 409) {
      res.status(409).json({ error: e.message, code: e.code });
      return;
    }
    throw err;
  }
});

/* ------------------------------------------------------------------ */
/* Phase 4: alerts (e.g. a receta the pharmacy dispensed was voided)    */
/* ------------------------------------------------------------------ */

/** Newest first. Available even when unverified / unpaid: they must reach the patient. */
facilitiesRouter.get("/me/alerts", requireFacilityAuth, (req, res, next) => {
  (async () => {
    const f = currentFacility(req, res);
    if (!f) return;
    const alerts = await getRecordStore().listAlerts(f.id, 50);
    res.setHeader("Cache-Control", "no-store");
    res.json(alerts);
  })().catch(next);
});

/** Mark an alert read ("Ya contacté al paciente"); logged (facility.alert_read), fail-closed. */
facilitiesRouter.post("/me/alerts/:alertId/read", requireFacilityAuth, (req, res, next) => {
  (async () => {
    const f = currentFacility(req, res);
    if (!f) return;
    const alertId = String(req.params.alertId).slice(0, 100);
    const store = getRecordStore();
    const mine = (await store.listAlerts(f.id, 500)).find((a) => a.id === alertId);
    if (!mine) {
      res.status(404).json({ error: "No encontramos esa alerta.", code: "ALERT_NOT_FOUND" });
      return;
    }
    let updated;
    try {
      updated = await store.markAlertRead(alertId, f.id, {
        actorType: f.kind,
        actorId: f.id,
        patientId: mine.patientId,
        action: "facility.alert_read",
        entity: `alert:${alertId}`,
        ipHash: hashClientIp(getClientIp(req)),
        userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : null,
      });
    } catch {
      res.status(503).json({ error: "No pudimos registrar la acción. Intenta de nuevo en unos segundos.", code: "ACCESS_LOG_FAILED" });
      return;
    }
    if (!updated) {
      res.status(404).json({ error: "No encontramos esa alerta.", code: "ALERT_NOT_FOUND" });
      return;
    }
    res.json(updated);
  })().catch(next);
});

