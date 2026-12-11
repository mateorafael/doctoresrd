/**
 * Electronic medical record: viewing, adding entries (signed entries are never
 * edited, only corrected by the signer), tags, PDFs, attachments and
 * pharmacy/laboratory fulfillment. Every access is logged.
 */
import { afterRecordCommit } from "../data/recordCommitEffects";
/**
 * EMR phase 2 — the medical record (expediente).
 *
 *   GET   /patients/me/record                     patient: own full record (read-only)
 *   GET   /patients/:id/record                    doctor | pharmacy | laboratory
 *   POST  /patients/:id/records                   doctor (any type) | laboratory (lab_result only)
 *   PATCH /patients/:id/bio                       doctor: blood type (tags go through /tags)
 *   POST  /patients/:id/tags                      doctor: add a header tag { category, tag }
 *   POST  /patients/:id/tags/remove               doctor: remove a header tag { category, tag }
 *   POST  /patients/:id/recovery-code             doctor: single-use claim / recovery code (shown once)
 *   GET   /records/:entryId/pdf                   prescription PDF (whoever may view it)
 *   POST  /records/:entryId/fulfill               pharmacy: prescription "Despachada" (once) | laboratory: lab order "Procesada" (once)
 *   GET   /records/:entryId/attachments/:attId    attachment bytes (whoever may view the entry)
 *
 * Rules (RECORD_PERMISSIONS in @doctoresrd/shared):
 *  - Doctors need a current exequátur verification + active plan; pharmacies /
 *    labs an admin-verified RNC + active plan (same gate as Buscar Paciente,
 *    re-checked on EVERY request — access never expires otherwise). A professional may only open a patient
 *    they found with a logged cédula lookup (knowing the cédula = the patient's
 *    consent to show the record).
 *  - Pharmacy: ONLY prescriptions + basic patient info. Lab: whole record, adds
 *    ONLY lab results. Patient: own record. Nobody edits or deletes: corrections
 *    are new entries (amendsEntryId) by the original author.
 *  - EVERY view, add, print, attachment download and bio change writes an
 *    access_logs row first; if it can't be written the request fails (503) and
 *    no clinical data is returned / nothing is changed.
 */
import { Router, type Request, type Response } from "express";
import { LAB_RESULTS_CODE_MAX, LAB_RESULTS_NOTE_MAX, normalizeLabResultsUrl, type LabResultsLink } from "@doctoresrd/shared";
import { CODED_ITEMS_MAX, CODEABLE_ENTRY_TYPES, type CodedItem, DENTAL_IMAGE_KIND_LABELS, DENTAL_LIMITS, DENTAL_PROCEDURE_LABELS, isDentalImageKind, dentalTeethLabel, isDentalProcedure, normalizeDentalTeeth, insuranceAuditDiff, normalizeInsurances } from "@doctoresrd/shared";
import { cie10Ready } from "../clinicalCodes/paho";
import { SUGGEST_TEXT_MAX, resolveCode, suggestCodes } from "../clinicalCodes/search";
import {
  BLOOD_TYPES,
  PRESCRIPTION_MEDICATION_FIELDS,
  PRESCRIPTION_MEDICATION_REQUIRED,
  RECORD_LIMITS,
  RECORD_PERMISSIONS,
  addableEntryTypes,
  ageFromBirthDate,
  canAddEntryType,
  canEditMedicalBio,
  canViewEntryType,
  formatCedula,
  formatDrDateTime,
  formatRnc,
  isDispensable,
  isProcessable,
  isLabOrderUrgency,
  LAB_ORDER_LIMITS,
  type LabOrderTest,
  maskCedula,
  isRecordEntryType,
  PATIENT_TAG_FIELD,
  isPatientTagCategory,
  normalizePatientTag,
  sameTag,
  formatRecoveryCode,
  type AccessLogAction,
  type AccountRole,
  type RecoveryCodeResult,
  type PatientRecordView,
  type PrescriptionData,
  type PrescriptionMedication,
  type RecordAttachmentMime,
  type RecordEntry,
  type RecordEntryData,
  type RecordEntryType,
} from "@doctoresrd/shared";
import {
  generateRecoveryCode,
  hashRecoveryCode,
  isPatientClaimed,
  setRecoveryCode,
  applyPatientTagChange,
  getFacility,
  getPatient,
  isGuardianPatientOf,
  toPatientLookup,
  updatePatientBio,
  type PatientRecord,
} from "../data/accountStore";
import { getPatientTagHistory } from "../data/patientTagHistory";
import { getAccessLog } from "../data/accessLog";
import { patientAccessLogPage } from "./accessLogViews";
import { getDoctor } from "../data/fake";
import {
  FulfillError,
  VoidContextRequiredError,
  getRecordStore,
  newRecordEntryId,
  type CreateResult,
  type NewAttachment,
} from "../data/recordStore";
import { buildPrescriptionVoidedEmail, sendFacilityEmail } from "../services/facilityEmails";
import { requirePatientAuth, requireRoles } from "../middleware/auth";
import { moduleLogger } from "../observability/logger";
import { sniffImageMime } from "../services/media";
import { optimizeImage, type ImageProfile } from "../services/imageOptimize";
import { renderPrescriptionPdf } from "../services/prescriptionPdf";
import { renderLabOrderPdf } from "../services/labOrderPdf";
import { renderDentalNotePdf } from "../services/dentalNotePdf";
import { renderDentalImagesPdf } from "../services/dentalImagesPdf";
import { clientKey, createLimiter, sendRateLimited } from "../services/rateLimit";
import { getClientIp, hashClientIp } from "../services/reviewSecurity";
import { lookupGate } from "./patientLookup";

const log = moduleLogger("records");

/** Record routes under /patients. */
export const recordsPatientRouter = Router();
/** Record entry file routes (PDF, attachments, fulfillment). */
export const recordFilesRouter = Router();

/** Record opens / downloads per account: 120 / 10 min; adds: 60 / 10 min. */
const recordViewLimiter = createLimiter(120, 10 * 60 * 1000, "records.recordViewLimiter");
const recordAddLimiter = createLimiter(60, 10 * 60 * 1000, "records.recordAddLimiter");
/** Typing in the comment box asks for suggestions (debounced on the client). */
const codeSuggestLimiter = createLimiter(600, 10 * 60 * 1000, "records.codeSuggestLimiter");

type Role = Exclude<AccountRole, "admin">;
type Fail = { status: number; code: string; error: string };

const professional = requireRoles("doctor", "pharmacy", "laboratory");
const anyAccount = requireRoles("patient", "doctor", "pharmacy", "laboratory");

/** Sends a failure. */
function fail(res: Response, f: Fail): void {
  res.status(f.status).json({ error: f.error, code: f.code });
}

const NOT_FOUND: Fail = { status: 404, code: "PATIENT_NOT_FOUND", error: "No encontramos ese paciente." };
const NOT_LOOKED_UP: Fail = {
  status: 403,
  code: "LOOKUP_REQUIRED",
  error: "Busca al paciente por su cédula antes de abrir su expediente.",
};

const LOG_FAILED: Fail = {
  status: 503,
  code: "ACCESS_LOG_FAILED",
  error: "No pudimos registrar el acceso al expediente. Intenta de nuevo en unos segundos.",
};

/** User-Agent for the audit log. */
function userAgent(req: Request): string | null {
  const ua = req.headers["user-agent"];
  return typeof ua === "string" ? ua : null;
}

/** Append the audit row; false (and a 503 already sent) when it can't be written. */
async function audit(
  req: Request,
  res: Response,
  action: AccessLogAction,
  patientId: string,
  entity: string
): Promise<boolean> {
  const { sub, role } = req.auth!;
  try {
    await getAccessLog().append(auditInput(req, action, patientId, entity));
    return true;
  } catch (err) {
    log.error({ err: { message: (err as Error)?.message }, actor: `${role}:${sub}`, action }, "access log write failed; refused");
    fail(res, LOG_FAILED);
    return false;
  }
}

/** Audit-log input for a record access. */
function auditInput(req: Request, action: AccessLogAction, patientId: string, entity: string) {
  return {
    actorType: req.auth!.role as AccountRole,
    actorId: req.auth!.sub,
    patientId,
    action,
    entity,
    ipHash: hashClientIp(getClientIp(req)),
    userAgent: userAgent(req),
  };
}

/**
 * May the logged-in account open this patient's record right now?
 * Returns the patient, or sends the error and returns null.
 */
async function resolveAccess(req: Request, res: Response, patientId: string): Promise<PatientRecord | null> {
  const { sub, role } = req.auth!;
  if (role === "patient") {
    const me = getPatient(sub);
    if (!me || !me.active) {
      fail(res, { status: 401, code: "UNAUTHORIZED", error: "Tu sesión ya no es válida. Inicia sesión de nuevo." });
      return null;
    }
    if (me.id === patientId) return me;
    // A guardian patient opens the record of their own dependents (menores de 18) — audited like any view.
    const dep = getPatient(patientId);
    if (dep && dep.active && isGuardianPatientOf(me.id, dep)) return dep;
    fail(res, NOT_FOUND);
    return null;
  }
  const gate = lookupGate(role, sub);
  if (!gate.ok) {
    fail(res, gate);
    return null;
  }
  const p = getPatient(patientId);
  if (!p || !p.active) {
    fail(res, NOT_FOUND);
    return null;
  }
  if (!(await getAccessLog().hasLookedUp(role as AccountRole, sub, p.id))) {
    fail(res, NOT_LOOKED_UP);
    return null;
  }
  return p;
}

/** Rate limit for record views; true if blocked. */
function viewLimited(req: Request, res: Response): boolean {
  const key = `${req.auth!.role}:${req.auth!.sub}`;
  if (recordViewLimiter.isLimited(key) || recordViewLimiter.isLimited(`ip:${clientKey(req)}`)) {
    sendRateLimited(res, recordViewLimiter.retryAfterSeconds(key), "Demasiadas consultas seguidas. Espera unos minutos.");
    return true;
  }
  recordViewLimiter.record(key);
  return false;
}

/** Entry types a role may see (pharmacies see prescriptions, labs see lab orders). */
function visibleTypesFor(role: Role): RecordEntryType[] | "all" {
  const v = RECORD_PERMISSIONS[role].view;
  return v === "all" || v === "own" ? "all" : [...v];
}

/** Record view for a role. */
async function buildView(role: Role, p: PatientRecord, viewerId: string): Promise<PatientRecordView> {
  const visible = visibleTypesFor(role);
  const entries = await getRecordStore().listForPatient(p.id, visible);
  const tagHistory = await getPatientTagHistory().forPatient(p.id, TAG_HISTORY_LIMIT);
  return {
    patient: toPatientLookup(p, new Date(), { role, id: viewerId }),
    entries,
    visibleTypes: visible,
    // Labs no longer upload results here: they process the order and may link their portal.
    canAddTypes: role === "laboratory" ? [] : addableEntryTypes(role),
    canEditBio: canEditMedicalBio(role),
    // The gate (verified + paying) already passed to get here.
    canFulfill: role === "pharmacy" || role === "laboratory",
    canEditTags: role === "doctor",
    tagHistory,
  };
}

const TAG_HISTORY_LIMIT = 200;

/** Logs the access and sends the record. */
async function sendRecord(req: Request, res: Response, patientId: string): Promise<void> {
  if (viewLimited(req, res)) return;
  const p = await resolveAccess(req, res, patientId);
  if (!p) return;
  if (!(await audit(req, res, "record.view", p.id, `patient:${p.id}`))) return;
  const view = await buildView(req.auth!.role as Role, p, req.auth!.sub);
  res.setHeader("Cache-Control", "no-store");
  res.json(view);
}

/** Patient's own record. */
recordsPatientRouter.get("/me/record", requirePatientAuth, (req, res, next) => {
  sendRecord(req, res, req.auth!.sub).catch(next);
});

/** Guardian patient: a dependent's record (resolveAccess only lets the guardian in; every view is logged). */
recordsPatientRouter.get("/me/dependents/:id/record", requirePatientAuth, (req, res, next) => {
  sendRecord(req, res, String(req.params.id).slice(0, 100)).catch(next);
});

/**
 * Doctor: who has opened this patient's record ("Accesos al expediente"). Same gate as viewing the record
 * (verified + plan, patient looked up first, so the creating doctor included); read-only and NOT itself logged.
 */
recordsPatientRouter.get("/:id/access-log", requireRoles("doctor"), (req, res, next) => {
  (async () => {
    if (viewLimited(req, res)) return;
    const p = await resolveAccess(req, res, String(req.params.id).slice(0, 100));
    if (!p) return;
    res.setHeader("Cache-Control", "no-store");
    res.json(await patientAccessLogPage(req, p.id));
  })().catch(next);
});

/** A patient's record (doctor, pharmacy, laboratory). */
recordsPatientRouter.get("/:id/record", professional, (req, res, next) => {
  sendRecord(req, res, String(req.params.id).slice(0, 100)).catch(next);
});

/* ------------------------------------------------------------------ */
/* Add an entry                                                         */
/* ------------------------------------------------------------------ */

function bad(code: string, error: string, extra: Record<string, unknown> = {}): Fail & Record<string, unknown> {
  return { status: 400, code, error, ...extra };
}

/** Multi-line text up to max chars. */
function text(raw: unknown, max: number): string | null | "invalid" {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") return "invalid";
  const t = raw.replace(/\r\n/g, "\n").trim();
  if (!t) return null;
  return t.length > max ? "invalid" : t;
}

/** Single-line text up to max chars. */
function line(raw: unknown, max: number): string | null | "invalid" {
  const t = text(raw, max);
  return typeof t === "string" && t !== "invalid" ? t.replace(/\s+/g, " ") : t;
}

/** Medications of a prescription, or an error. */
export function parseMedications(raw: unknown): PrescriptionMedication[] | Fail {
  if (!Array.isArray(raw) || raw.length === 0) {
    return bad("MEDICATIONS_REQUIRED", "Agrega al menos un medicamento a la receta.");
  }
  if (raw.length > RECORD_LIMITS.medications) {
    return bad("TOO_MANY_MEDICATIONS", `Máximo ${RECORD_LIMITS.medications} medicamentos por receta.`);
  }
  const out: PrescriptionMedication[] = [];
  for (let i = 0; i < raw.length; i++) {
    const m = raw[i] as Record<string, unknown> | null;
    if (!m || typeof m !== "object") return bad("INVALID_MEDICATION", `Medicamento ${i + 1}: datos inválidos.`);
    const med = {} as PrescriptionMedication;
    for (const k of PRESCRIPTION_MEDICATION_FIELDS) {
      const v = line(m[k], k === "instructions" ? RECORD_LIMITS.instructions : RECORD_LIMITS.field);
      if (v === "invalid") return bad("INVALID_MEDICATION", `Medicamento ${i + 1}: «${k}» no es válido.`, { field: k, index: i });
      if (!v && PRESCRIPTION_MEDICATION_REQUIRED.includes(k)) {
        return bad("MEDICATION_FIELD_REQUIRED", `Medicamento ${i + 1}: completa todos los campos (falta «${k}»).`, {
          field: k,
          index: i,
        });
      }
      med[k] = v ?? "";
    }
    out.push(med);
  }
  return out;
}

/** Tests of a lab order, or an error. */
export function parseLabTests(raw: unknown): LabOrderTest[] | Fail {
  if (!Array.isArray(raw) || raw.length === 0) return bad("TESTS_REQUIRED", "Agrega al menos un estudio a la orden.");
  if (raw.length > LAB_ORDER_LIMITS.tests) return bad("TOO_MANY_TESTS", `Máximo ${LAB_ORDER_LIMITS.tests} estudios por orden.`);
  const out: LabOrderTest[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    const name = line(typeof item === "string" ? item : (item as { name?: unknown } | null)?.name, LAB_ORDER_LIMITS.test);
    if (name === "invalid" || !name) return bad("INVALID_TEST", `Estudio ${i + 1}: escribe el nombre del estudio.`, { index: i });
    if (out.some((o) => o.name.toLowerCase() === name.toLowerCase())) continue;
    out.push({ name });
  }
  return out;
}

const PDF_MAGIC = Buffer.from("%PDF-", "latin1");

/** Real type from the first bytes: PDF, JPEG, PNG or WebP (never the client's label). */
export function sniffAttachmentMime(buf: Buffer): RecordAttachmentMime | null {
  if (buf.length >= 5 && buf.subarray(0, 5).equals(PDF_MAGIC)) return "application/pdf";
  return sniffImageMime(buf);
}

const EXT: Record<RecordAttachmentMime, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/** Safe display name: no paths / control chars, extension matching the real type. */
export function safeFileName(raw: unknown, mime: RecordAttachmentMime): string {
  const base = String(typeof raw === "string" ? raw : "")
    .split(/[\\/]/)
    .pop()!
    // eslint-disable-next-line no-control-regex -- strip control chars from file names
    .replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "")
    .replace(/\.[A-Za-z0-9]{1,5}$/, "")
    .trim()
    .slice(0, 100);
  return `${base || "adjunto"}.${EXT[mime]}`;
}

/** Validates and stores attachments. */
async function parseAttachments(raw: unknown, profile: ImageProfile = "photo"): Promise<NewAttachment[] | Fail> {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return bad("INVALID_ATTACHMENTS", "Adjuntos inválidos.");
  if (raw.length > RECORD_LIMITS.attachments) {
    return bad("TOO_MANY_ATTACHMENTS", `Máximo ${RECORD_LIMITS.attachments} archivos por entrada.`);
  }
  const out: NewAttachment[] = [];
  let total = 0;
  for (const a of raw as Array<Record<string, unknown>>) {
    const b64 = typeof a?.dataBase64 === "string" ? a.dataBase64 : "";
    const buf = Buffer.from(b64.replace(/^data:[^;]+;base64,/, ""), "base64");
    if (!buf.length) return bad("INVALID_ATTACHMENTS", "Uno de los archivos está vacío o dañado.");
    if (buf.length > RECORD_LIMITS.attachmentBytes) {
      return bad("ATTACHMENT_TOO_LARGE", "Cada archivo debe pesar 5 MB o menos.");
    }
    total += buf.length;
    if (total > RECORD_LIMITS.attachmentTotalBytes) {
      return bad("ATTACHMENT_TOO_LARGE", "Los archivos juntos deben pesar 15 MB o menos.");
    }
    const mime = sniffAttachmentMime(buf);
    if (!mime) return bad("UNSUPPORTED_ATTACHMENT_TYPE", "Formato no permitido: sube PDF, JPG, PNG o WebP.");
    if (mime === "application/pdf") {
      out.push({ fileName: safeFileName(a?.fileName, mime), mimeType: mime, data: buf });
    } else {
      // Images: cap dimensions, strip EXIF/GPS and re-encode (PDFs are stored untouched).
      const o = await optimizeImage(buf, mime, profile);
      const finalMime = (o.mimeType === "image/webp" ? "image/webp" : mime) as RecordAttachmentMime;
      out.push({ fileName: safeFileName(a?.fileName, finalMime), mimeType: finalMime, data: o.data });
    }
  }
  return out;
}

/** When the event happened (not in the future). */
function parseOccurredAt(raw: unknown, now: Date): string | Fail {
  if (raw === undefined || raw === null || raw === "") return now.toISOString();
  const d = typeof raw === "string" ? new Date(raw) : null;
  if (!d || Number.isNaN(d.getTime())) return bad("INVALID_DATE", "La fecha y hora no son válidas.");
  if (d.getTime() > now.getTime() + 5 * 60 * 1000) return bad("INVALID_DATE", "La fecha no puede estar en el futuro.");
  if (d.getUTCFullYear() < 1900) return bad("INVALID_DATE", "La fecha no es válida.");
  return d.toISOString();
}

type Author = {
  signedByName: string;
  signedByCredential: string | null;
  institution: string | null;
  prescriber?: PrescriptionData["prescriber"];
};

/** Who signs: snapshot of the doctor / lab at signing time. */
function resolveAuthor(req: Request, body: Record<string, unknown>, type: RecordEntryType): Author | Fail {
  const { sub, role } = req.auth!;
  if (role === "doctor") {
    const d = getDoctor(sub)!;
    const loc = typeof body.locationId === "string" ? d.locations.find((l) => l.id === body.locationId) : undefined;
    if (body.locationId && !loc) return bad("INVALID_LOCATION", "Ese consultorio no es tuyo.");
    const customName = line(body.institutionName, 160);
    const customAddress = line(body.institutionAddress, 300);
    const customPhone = line(body.institutionPhone, 25);
    if (customName === "invalid" || customAddress === "invalid" || customPhone === "invalid") {
      return bad("INVALID_INSTITUTION", "Los datos del centro no son válidos.");
    }
    const place = loc ?? (customName ? null : d.locations[0]);
    const institutionName = customName ?? place?.name ?? null;
    const institutionAddress =
      customAddress ?? (place ? [place.address, place.city].filter(Boolean).join(", ") : null);
    const phone = customPhone ?? place?.phone ?? null;
    const specialty =
      [d.specialtyNameEs ?? d.specialtyName, d.subspecialtyNameEs ?? d.subspecialtyName].filter(Boolean).join(" — ") || null;
    const exequatur = d.exequaturNumber?.trim() || null;
    if ((type === "prescription" || type === "lab_order") && (!institutionName || !institutionAddress)) {
      return bad(
        "INSTITUTION_REQUIRED",
        `${type === "lab_order" ? "La orden" : "La receta"} necesita el nombre y la dirección del centro: elige un consultorio o escríbelos.`
      );
    }
    return {
      signedByName: d.name,
      signedByCredential: exequatur ? `Exequátur ${exequatur}` : null,
      institution: institutionName,
      prescriber: {
        name: d.name,
        specialty,
        exequatur,
        institutionName: institutionName ?? "",
        institutionAddress: institutionAddress ?? "",
        phone,
      },
    };
  }
  const f = getFacility(sub)!;
  const signer = line(body.signerName, 120);
  if (signer === "invalid") return bad("INVALID_SIGNER", "El nombre de quien firma no es válido.");
  return {
    signedByName: signer ?? f.name,
    signedByCredential: f.licenseNumber
      ? `Habilitación MISPAS ${f.licenseNumber}`
      : f.rnc
        ? `RNC ${formatRnc(f.rnc)}`
        : null,
    institution: f.name,
  };
}

/** Patient's primary ARS. */
function primaryInsurance(p: PatientRecord) {
  const i = p.insurances?.[0];
  return i ? { insurerName: i.insurerName, plan: i.plan, policyNumber: i.policyNumber } : null;
}

/**
 * POST /patients/code-suggestions { text } — doctors. Keyword suggestions (no AI) of CIE-10 / LOINC /
 * DSM-5 codes for the comment being written. Read-only: nothing is stored or added; the doctor taps to
 * confirm each code, which then travels with the entry (POST /:id/records `codes`) and is audit-logged.
 */
recordsPatientRouter.post("/code-suggestions", requireRoles("doctor"), (req, res, next) => {
  (async () => {
    const key = `${req.auth!.role}:${req.auth!.sub}`;
    if (codeSuggestLimiter.isLimited(key)) {
      sendRateLimited(res, codeSuggestLimiter.retryAfterSeconds(key), "Demasiadas búsquedas seguidas. Espera un momento.");
      return;
    }
    codeSuggestLimiter.record(key);
    const text = (req.body ?? {}).text;
    if (typeof text !== "string" || text.length > SUGGEST_TEXT_MAX) {
      return fail(res, bad("INVALID_TEXT", `El texto debe tener hasta ${SUGGEST_TEXT_MAX} caracteres.`));
    }
    await cie10Ready(); // OMS/OPS CIE-10 is read at runtime (cached); never blocks long
    const { suggestions, negated } = suggestCodes(text);
    res.json({
      suggestions: suggestions.map(({ system, code, display }) => ({ system, code, display })),
      negated,
    });
  })().catch(next);
});

/** Shared with B4 signing (materialization runs the SAME checks as the direct call). */
export function addRecordHandler(req: Request, res: Response): Promise<void> {
  return (async () => {
    const { sub, role } = req.auth!;
    const key = `${role}:${sub}`;
    if (recordAddLimiter.isLimited(key)) {
      sendRateLimited(res, recordAddLimiter.retryAfterSeconds(key), "Demasiadas entradas seguidas. Espera unos minutos.");
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const type = body.type;
    if (!isRecordEntryType(type)) return fail(res, bad("INVALID_TYPE", "Tipo de entrada no válido."));
    if (!canAddEntryType(role, type)) {
      return fail(res, {
        status: 403,
        code: "ENTRY_TYPE_NOT_ALLOWED",
        error: role === "laboratory" ? "Los laboratorios solo pueden agregar resultados de laboratorio." : "No puedes agregar este tipo de entrada.",
      });
    }
    const p = await resolveAccess(req, res, String(req.params.id).slice(0, 100));
    if (!p) return;

    const now = new Date();
    // Corrections: same patient, same type, same author. The original stays.
    let amendsEntryId: string | null = null;
    if (body.amendsEntryId !== undefined && body.amendsEntryId !== null && body.amendsEntryId !== "") {
      const orig = typeof body.amendsEntryId === "string" ? await getRecordStore().get(body.amendsEntryId.slice(0, 100)) : null;
      if (!orig || orig.patientId !== p.id) return fail(res, { status: 404, code: "ENTRY_NOT_FOUND", error: "No encontramos la entrada a corregir." });
      if (orig.type !== type) return fail(res, bad("AMENDMENT_TYPE_MISMATCH", "La corrección debe ser del mismo tipo que la entrada original."));
      if (orig.authorType !== role || orig.authorId !== sub) {
        return fail(res, {
          status: 403,
          code: "AMENDMENT_NOT_AUTHOR",
          error: "Solo quien firmó la entrada puede corregirla. Puedes agregar una entrada nueva.",
        });
      }
      // Phase 4: a dispensed receta may be corrected too — the correction voids it
      // ("Anulada") and the dispensing pharmacy is alerted (see below).
      if (orig.type === "lab_order" && orig.fulfilledAt) {
        return fail(res, {
          status: 409,
          code: "LAB_ORDER_PROCESSED",
          error: `Esta orden ya fue procesada${orig.fulfilledByName ? ` por ${orig.fulfilledByName}` : ""}: crea una orden nueva en lugar de corregirla.`,
        });
      }
      amendsEntryId = orig.id;
    }

    let title = line(body.title, RECORD_LIMITS.title);
    const entryBody = text(body.body, RECORD_LIMITS.body);
    if (title === "invalid") return fail(res, bad("INVALID_TITLE", `El título debe tener hasta ${RECORD_LIMITS.title} caracteres.`));
    if (entryBody === "invalid") return fail(res, bad("INVALID_BODY", `El texto debe tener hasta ${RECORD_LIMITS.body} caracteres.`));

    const author = resolveAuthor(req, body, type);
    if ("status" in author) return fail(res, author);

    let occurredAt: string;
    let data: RecordEntryData = { kind: "basic" };
    let attachments: NewAttachment[] = [];
    if (type === "prescription") {
      // A receta is dated when it is signed.
      occurredAt = now.toISOString();
      const meds = parseMedications(body.medications);
      if (!Array.isArray(meds)) return fail(res, meds);
      const diagnosis = line(body.diagnosis, RECORD_LIMITS.diagnosis);
      if (diagnosis === "invalid") return fail(res, bad("INVALID_DIAGNOSIS", "El diagnóstico no es válido."));
      if (body.attachments) return fail(res, bad("ATTACHMENTS_NOT_ALLOWED", "Las recetas no llevan archivos adjuntos."));
      data = {
        kind: "prescription",
        patient: {
          name: p.name,
          cedula: formatCedula(p.cedula ?? ""),
          birthDate: p.birthDate,
          age: ageFromBirthDate(p.birthDate, now),
          insurance: primaryInsurance(p),
        },
        prescriber: author.prescriber!,
        medications: meds,
        diagnosis,
      };
      title = title ?? meds.map((m) => `${m.name} ${m.concentration}`).join(", ").slice(0, RECORD_LIMITS.title);
    } else if (type === "lab_order") {
      // An order is dated when it is signed.
      occurredAt = now.toISOString();
      const tests = parseLabTests(body.tests);
      if (!Array.isArray(tests)) return fail(res, tests);
      const reason = line(body.reason, LAB_ORDER_LIMITS.reason);
      if (reason === "invalid" || !reason) return fail(res, bad("REASON_REQUIRED", "Escribe el motivo o diagnóstico de la orden."));
      const urgency = body.urgency === undefined || body.urgency === null || body.urgency === "" ? "routine" : body.urgency;
      if (!isLabOrderUrgency(urgency)) return fail(res, bad("INVALID_URGENCY", "La urgencia debe ser rutina, urgente o inmediata."));
      if (body.fasting !== undefined && typeof body.fasting !== "boolean") return fail(res, bad("INVALID_FASTING", "El campo «en ayunas» no es válido."));
      if (body.attachments) return fail(res, bad("ATTACHMENTS_NOT_ALLOWED", "Las órdenes no llevan archivos adjuntos."));
      data = {
        kind: "lab_order",
        patient: {
          name: p.name,
          cedula: formatCedula(p.cedula ?? ""),
          birthDate: p.birthDate,
          age: ageFromBirthDate(p.birthDate, now),
          insurance: primaryInsurance(p),
        },
        prescriber: author.prescriber!,
        tests,
        reason,
        urgency,
        fasting: body.fasting === true,
      };
      title = title ?? tests.map((x) => x.name).join(", ").slice(0, RECORD_LIMITS.title);
    } else if (type === "dental_note") {
      const when = parseOccurredAt(body.occurredAt, now);
      if (typeof when !== "string") return fail(res, when);
      occurredAt = when;
      const teeth = normalizeDentalTeeth(body.teeth);
      if (!teeth.ok) return fail(res, bad("INVALID_TEETH", teeth.message));
      if (!isDentalProcedure(body.procedure)) return fail(res, bad("INVALID_PROCEDURE", "Elige el procedimiento dental."));
      const procedureOther = line(body.procedureOther, DENTAL_LIMITS.procedureOther);
      if (procedureOther === "invalid") return fail(res, bad("INVALID_PROCEDURE", "El nombre del procedimiento no es válido."));
      if (body.procedure === "otro" && !procedureOther) return fail(res, bad("PROCEDURE_OTHER_REQUIRED", "Escribe el procedimiento (Otro)."));
      const diagnosis = line(body.diagnosis, DENTAL_LIMITS.diagnosis);
      const plan = line(body.plan, DENTAL_LIMITS.plan);
      if (diagnosis === "invalid" || plan === "invalid") return fail(res, bad("INVALID_DENTAL_FIELD", "El diagnóstico o el plan no son válidos."));
      let nextVisit: string | null = null;
      if (body.nextVisit !== undefined && body.nextVisit !== null && body.nextVisit !== "") {
        const nv = typeof body.nextVisit === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.nextVisit) ? body.nextVisit : null;
        const dt = nv ? new Date(`${nv}T00:00:00.000Z`) : null;
        if (!nv || !dt || Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== nv || dt.getUTCFullYear() > 2100) {
          return fail(res, bad("INVALID_NEXT_VISIT", "La fecha de la próxima cita no es válida."));
        }
        if (nv < when.slice(0, 10)) return fail(res, bad("INVALID_NEXT_VISIT", "La próxima cita no puede ser anterior a la nota."));
        nextVisit = nv;
      }
      if (!teeth.value.length && body.procedure !== "limpieza" && body.procedure !== "ortodoncia" && body.procedure !== "otro") {
        return fail(res, bad("TEETH_REQUIRED", "Marca al menos un diente afectado en el odontograma."));
      }
      const files = await parseAttachments(body.attachments, "xray");
      if (!Array.isArray(files)) return fail(res, files);
      attachments = files;
      data = {
        kind: "dental_note",
        patient: { name: p.name, cedula: formatCedula(p.cedula ?? ""), birthDate: p.birthDate, age: ageFromBirthDate(p.birthDate, now) },
        prescriber: author.prescriber!,
        teeth: teeth.value,
        procedure: body.procedure,
        procedureOther: body.procedure === "otro" ? procedureOther : null,
        diagnosis,
        plan,
        nextVisit,
      };
      const procLabel = body.procedure === "otro" ? (procedureOther ?? "Otro") : DENTAL_PROCEDURE_LABELS[body.procedure].es;
      title = title ?? `${procLabel}${teeth.value.length ? ` — ${dentalTeethLabel(teeth.value)}` : ""}`.slice(0, RECORD_LIMITS.title);
    } else if (type === "dental_images") {
      // Imágenes dentales: radiographs / intraoral photos. Doctors only (RECORD_PERMISSIONS); hidden from pharmacies and labs.
      const when = parseOccurredAt(body.occurredAt, now);
      if (typeof when !== "string") return fail(res, when);
      occurredAt = when;
      if (!isDentalImageKind(body.imageKind)) return fail(res, bad("INVALID_IMAGE_KIND", "Elige el tipo de imagen dental."));
      const teethRaw = Array.isArray(body.teeth) ? (body.teeth as unknown[]).map((t) => ({ tooth: typeof t === "object" && t !== null ? (t as Record<string, unknown>).tooth : t, surfaces: [] })) : body.teeth;
      const teeth = normalizeDentalTeeth(teethRaw);
      if (!teeth.ok) return fail(res, bad("INVALID_TEETH", teeth.message));
      const files = await parseAttachments(body.attachments, "xray");
      if (!Array.isArray(files)) return fail(res, files);
      if (files.length === 0) return fail(res, bad("IMAGES_REQUIRED", "Adjunta al menos una imagen o PDF."));
      attachments = files;
      const teethOnly = teeth.value.map((x) => ({ tooth: x.tooth, surfaces: [] as never[] }));
      data = {
        kind: "dental_images",
        patient: { name: p.name, cedula: formatCedula(p.cedula ?? ""), birthDate: p.birthDate, age: ageFromBirthDate(p.birthDate, now) },
        prescriber: author.prescriber!,
        imageKind: body.imageKind,
        teeth: teethOnly,
      };
      const kindLabel = DENTAL_IMAGE_KIND_LABELS[body.imageKind].es;
      title = title ?? `${kindLabel}${teethOnly.length ? ` — ${dentalTeethLabel(teethOnly)}` : ""}`.slice(0, RECORD_LIMITS.title);
    } else {
      const when = parseOccurredAt(body.occurredAt, now);
      if (typeof when !== "string") return fail(res, when);
      occurredAt = when;
      if (!title) return fail(res, bad("TITLE_REQUIRED", "Escribe un título para la entrada."));
      if (type === "note" && !entryBody) return fail(res, bad("BODY_REQUIRED", "Escribe el contenido de la nota."));
      if (type === "vaccination") {
        const doseLabel = line(body.doseLabel, RECORD_LIMITS.field);
        const lot = line(body.lot, RECORD_LIMITS.field);
        if (doseLabel === "invalid" || lot === "invalid") return fail(res, bad("INVALID_VACCINE", "Los datos de la vacuna no son válidos."));
        data = { kind: "vaccination", doseLabel, lot };
      }
      // Laboratories no longer upload result files/images (cost): they leave a link to
      // their own results portal when processing the lab order. Stored files stay readable.
      // LAB_FILE_UPLOADS=1 re-enables uploads (tests that seed legacy lab files only).
      if (role === "laboratory" && process.env.LAB_FILE_UPLOADS !== "1" && Array.isArray(body.attachments) && body.attachments.length > 0) {
        return fail(res, bad("LAB_FILES_DISABLED", "Los laboratorios ya no suben archivos: al procesar la orden puedes dejar el enlace a tu portal de resultados."));
      }
      const files = await parseAttachments(body.attachments);
      if (!Array.isArray(files)) return fail(res, files);
      attachments = files;
      if (type === "lab_result" && !entryBody && attachments.length === 0) {
        return fail(res, bad("RESULT_REQUIRED", "Escribe el resultado o adjunta el PDF / imagen del resultado."));
      }
    }

    // Codes the doctor confirmed under the comment. Resolved against the bundled lists: names and
    // canonical codes come from the server, never from the client. Never added automatically.
    let auditCodes = "";
    if (body.codes !== undefined && body.codes !== null) {
      await cie10Ready();
      if (role !== "doctor" || !CODEABLE_ENTRY_TYPES.includes(type)) {
        return fail(res, bad("CODES_NOT_ALLOWED", "Los códigos solo se pueden agregar a notas y procedimientos."));
      }
      if (!Array.isArray(body.codes) || body.codes.length > CODED_ITEMS_MAX) {
        return fail(res, bad("INVALID_CODES", `Puedes confirmar hasta ${CODED_ITEMS_MAX} códigos por entrada.`));
      }
      const codes: CodedItem[] = [];
      for (const c of body.codes as unknown[]) {
        const raw = (c ?? {}) as Record<string, unknown>;
        const item = resolveCode(raw.system, raw.code);
        if (!item) return fail(res, bad("INVALID_CODE", "Uno de los códigos no es válido."));
        if (!codes.some((x) => x.system === item.system && x.code === item.code)) codes.push(item);
      }
      if (codes.length) {
        data = { ...data, codes };
        auditCodes = ` codes:${codes.map((x) => `${x.system} ${x.code}`).join(";")}`;
      }
    }

    const id = newRecordEntryId();
    recordAddLimiter.record(key);
    let result: CreateResult;
    try {
      result = await getRecordStore().create(
        {
          id,
          patientId: p.id,
          type,
          title: title!,
          body: entryBody ?? "",
          occurredAt,
          authorType: role as AccountRole,
          authorId: sub,
          signedByName: author.signedByName,
          signedByCredential: author.signedByCredential,
          institution: author.institution,
          data,
          amendsEntryId,
        },
        attachments,
        auditInput(req, "record.add", p.id, `record:${id}${auditCodes}`),
        amendsEntryId
          ? {
              patientName: p.name,
              patientCedulaMasked: p.cedula ? maskCedula(p.cedula) : "Sin cédula",
              doctorName: author.signedByName,
              voidAudit: auditInput(req, "prescription.void", p.id, `record:${amendsEntryId}`),
            }
          : undefined
      );
    } catch (err) {
      log.error(
        { err: { message: (err as Error)?.message, code: err instanceof VoidContextRequiredError ? err.code : undefined }, actor: key },
        "record add failed (entry + audit not written)"
      );
      return fail(res, {
        status: 503,
        code: "RECORD_WRITE_FAILED",
        error: "No pudimos guardar la entrada. Intenta de nuevo en unos segundos.",
      });
    }
    const entry = result.entry;
    if (result.voidAlert) {
      const alert = result.voidAlert;
      log.info({ actor: key, patientId: p.id, voidedEntryId: alert.entryId, facilityId: alert.facilityId }, "dispensed prescription voided; pharmacy alerted");
      const pharmacy = getFacility(alert.facilityId);
      if (pharmacy) {
        afterRecordCommit(() => {
          void sendFacilityEmail(() =>
            buildPrescriptionVoidedEmail({ facility: { email: pharmacy.email, name: pharmacy.name, kind: pharmacy.kind } })
          );
        });
      }
    }
    log.info({ actor: key, patientId: p.id, type, entryId: entry.id, amends: amendsEntryId, files: attachments.length }, "record entry added");
    res.status(201).json(entry);
  })();
}
/** Adds an entry (consultation, prescription, lab order, correction…). */
recordsPatientRouter.post("/:id/records", requireRoles("doctor", "laboratory"), (req, res, next) => {
  addRecordHandler(req, res).catch(next);
});

/* ------------------------------------------------------------------ */
/* Medical bio (doctors)                                                */
/* ------------------------------------------------------------------ */

recordsPatientRouter.patch("/:id/bio", requireRoles("doctor"), (req, res, next) => {
  (async () => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const patch: {
      bloodType?: string | null;
      medicalConditions?: string[];
      allergies?: string[];
      continuousMedications?: string[];
    } = {};
    if ("bloodType" in body) {
      const v = body.bloodType;
      if (v === null || v === "") patch.bloodType = null;
      else if (typeof v === "string" && (BLOOD_TYPES as readonly string[]).includes(v)) patch.bloodType = v;
      else return fail(res, bad("INVALID_BLOOD_TYPE", "Tipo de sangre no válido."));
    }
    // Allergies / continuous medications / conditions are header tags: one add or
    // remove at a time through /tags, each logged and kept in the tag history.
    const listField = (["medicalConditions", "allergies", "continuousMedications"] as const).find((k) => k in body);
    if (listField) {
      return fail(
        res,
        bad("USE_TAG_ENDPOINTS", "Las alergias, medicamentos continuos y condiciones se editan con «Editar etiquetas».", {
          field: listField,
        })
      );
    }
    if (!Object.keys(patch).length) return fail(res, bad("NOTHING_TO_UPDATE", "No hay cambios."));
    const p = await resolveAccess(req, res, String(req.params.id).slice(0, 100));
    if (!p) return;
    if (!(await audit(req, res, "patient.bio_update", p.id, `patient:${p.id}`))) return;
    const d = getDoctor(req.auth!.sub)!;
    updatePatientBio(p, patch, d.name);
    res.setHeader("Cache-Control", "no-store");
    res.json(toPatientLookup(p, new Date(), { role: "doctor", id: req.auth!.sub }));
  })().catch(next);
});

/* ------------------------------------------------------------------ */
/* Seguro médico (doctors): replaces the list (principal + secundario)  */
/* ------------------------------------------------------------------ */

/**
 * PUT /patients/:id/insurance { insurances: [...] } — any verified doctor with exequátur who can open the
 * record (also unclaimed patients and dependents). Logged fail-closed BEFORE the change (who, old → new,
 * policy number masked); an unchanged list writes nothing.
 */
recordsPatientRouter.put("/:id/insurance", (req, _res, next) => (req.params.id === "me" ? next("route") : next()), requireRoles("doctor"), (req, res, next) => {
  (async () => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!("insurances" in body)) return fail(res, bad("NOTHING_TO_UPDATE", "No hay cambios."));
    const ins = normalizeInsurances(body.insurances);
    if (!ins.ok) return fail(res, bad(ins.code, ins.message, { index: ins.index }));
    const p = await resolveAccess(req, res, String(req.params.id).slice(0, 100));
    if (!p) return;
    const before = p.insurances ?? [];
    const diff = insuranceAuditDiff(before, ins.value);
    if (diff !== "insurance sin cambios") {
      if (!(await audit(req, res, "patient.insurance_update", p.id, `patient:${p.id} ${diff}`))) return;
      p.insurances = ins.value;
    }
    res.setHeader("Cache-Control", "no-store");
    res.json(toPatientLookup(p, new Date(), { role: "doctor", id: req.auth!.sub }));
  })().catch(next);
});

/* ------------------------------------------------------------------ */
/* Header tags (doctors): one add / remove at a time, logged + history  */
/* ------------------------------------------------------------------ */

function tagRoute(action: "add" | "remove") {
  return (req: Request, res: Response, next: (err?: unknown) => void) => {
    (async () => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      if (!isPatientTagCategory(body.category)) {
        return fail(res, bad("INVALID_TAG_CATEGORY", "Elige la categoría: alergia, medicamento continuo o condición."));
      }
      const tag = normalizePatientTag(body.tag);
      if (!tag) {
        return fail(res, bad("INVALID_TAG", `Escribe la etiqueta (máximo ${RECORD_LIMITS.bioItem} caracteres).`));
      }
      const category = body.category;
      const field = PATIENT_TAG_FIELD[category];
      const p = await resolveAccess(req, res, String(req.params.id).slice(0, 100));
      if (!p) return;
      const current = p[field] ?? [];
      const existing = current.find((x) => sameTag(x, tag));
      if (action === "add") {
        if (existing) return fail(res, { status: 409, code: "TAG_EXISTS", error: "Esa etiqueta ya está en el perfil del paciente." });
        if (current.length >= RECORD_LIMITS.bioItems) {
          return fail(res, bad("TOO_MANY_TAGS", `Máximo ${RECORD_LIMITS.bioItems} etiquetas por categoría.`));
        }
      } else if (!existing) {
        return fail(res, { status: 404, code: "TAG_NOT_FOUND", error: "Esa etiqueta ya no está en el perfil del paciente." });
      }
      const d = getDoctor(req.auth!.sub)!;
      // The stored spelling for a removal (case may differ from what was sent).
      const value = action === "add" ? tag : existing!;
      const auditAction: AccessLogAction = action === "add" ? "patient.tag_add" : "patient.tag_remove";
      let change;
      try {
        change = await getPatientTagHistory().record(
          { patientId: p.id, category, tag: value, action, doctorId: d.id, doctorName: d.name },
          auditInput(req, auditAction, p.id, `patient:${p.id}`)
        );
      } catch (err) {
        log.error({ err: { message: (err as Error)?.message }, actor: `doctor:${d.id}`, action: auditAction }, "tag change not logged; refused");
        return fail(res, LOG_FAILED);
      }
      applyPatientTagChange(p, field, value, action, d.name);
      res.setHeader("Cache-Control", "no-store");
      res.status(action === "add" ? 201 : 200).json({ patient: toPatientLookup(p, new Date(), { role: "doctor", id: req.auth!.sub }), change });
    })().catch(next);
  };
}

/** Doctor adds a tag (allergy, medication, condition). */
recordsPatientRouter.post("/:id/tags", requireRoles("doctor"), tagRoute("add"));
/** Doctor removes a tag. */
recordsPatientRouter.post("/:id/tags/remove", requireRoles("doctor"), tagRoute("remove"));

/* ------------------------------------------------------------------ */
/* Claim / recovery code (doctors)                                      */
/* ------------------------------------------------------------------ */

/** Per doctor: 30 codes / day. */
const recoveryCodeLimiter = createLimiter(30, 24 * 60 * 60 * 1000, "records.recoveryCodeLimiter");

/**
 * POST /patients/:id/recovery-code — single-use code (~49 bits, 30 days) that
 * lets the patient claim a "no reclamado" profile at sign-up or recover a claimed
 * account. Shown ONCE (stored as a bcrypt hash); a new code replaces the old one.
 * Logged fail-closed (patient.recovery_code) before the code exists.
 */
recordsPatientRouter.post("/:id/recovery-code", requireRoles("doctor"), (req, res, next) => {
  (async () => {
    const p = await resolveAccess(req, res, String(req.params.id).slice(0, 100));
    if (!p) return;
    const doctorId = req.auth!.sub;
    if (p.isDependent) {
      res.status(409).json({
        error: "Un dependiente no tiene cuenta: al cumplir 18 se migra a cuenta común y ahí se genera su código.",
        code: "DEPENDENT_NOT_MIGRATED",
      });
      return;
    }
    if (recoveryCodeLimiter.isLimited(doctorId)) {
      sendRateLimited(res, recoveryCodeLimiter.retryAfterSeconds(doctorId), "Generaste muchos códigos hoy. Inténtalo mañana.");
      return;
    }
    const code = generateRecoveryCode();
    const hash = await hashRecoveryCode(code);
    if (!(await audit(req, res, "patient.recovery_code", p.id, `patient:${p.id}`))) return;
    recoveryCodeLimiter.record(doctorId);
    const state = setRecoveryCode(p, hash, doctorId);
    const body: RecoveryCodeResult = {
      code: formatRecoveryCode(code),
      expiresAt: state.expiresAt,
      patientName: p.name,
      cedula: formatCedula(p.cedula ?? ""),
      purpose: isPatientClaimed(p) ? "recovery" : "claim",
    };
    log.info({ actor: `doctor:${doctorId}`, patient: p.id }, "recovery code generated");
    res.setHeader("Cache-Control", "no-store");
    res.status(201).json(body);
  })().catch(next);
});

/* ------------------------------------------------------------------ */
/* PDF + attachments                                                    */
/* ------------------------------------------------------------------ */

/** The entry, if this account may see it (patient's own, or permitted type + looked-up patient). */
async function entryForViewer(req: Request, res: Response): Promise<RecordEntry | null> {
  if (viewLimited(req, res)) return null;
  const e = await getRecordStore().get(String(req.params.entryId).slice(0, 100));
  const role = req.auth!.role;
  const notFound: Fail = { status: 404, code: "ENTRY_NOT_FOUND", error: "No encontramos esa entrada." };
  if (!e) {
    fail(res, notFound);
    return null;
  }
  if (!canViewEntryType(role, e.type)) {
    fail(res, notFound);
    return null;
  }
  const p = await resolveAccess(req, res, e.patientId);
  return p ? e : null;
}

/** Entry PDF. */
recordFilesRouter.get("/:entryId/pdf", anyAccount, (req, res, next) => {
  (async () => {
    const e = await entryForViewer(req, res);
    if (!e) return;
    if (e.type !== "prescription" && e.type !== "lab_order" && e.type !== "dental_note" && e.type !== "dental_images") return fail(res, bad("NOT_A_PRESCRIPTION", "Solo las recetas, órdenes, notas e imágenes dentales se descargan en PDF."));
    if (!(await audit(req, res, "record.print", e.patientId, `record:${e.id}`))) return;
    if (e.type === "dental_images") {
      const store = getRecordStore();
      const images: Array<{ fileName: string; mimeType: string; data: Buffer }> = [];
      for (const a of e.attachments) {
        const f = await store.getAttachment(a.id);
        if (f && f.entryId === e.id) images.push({ fileName: f.fileName, mimeType: f.mimeType, data: Buffer.from(f.data) });
      }
      const pdf = await renderDentalImagesPdf(e, images);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="imagenes-dentales-${e.occurredAt.slice(0, 10)}-${e.id}.pdf"`);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.end(pdf);
      return;
    }
    if (e.type === "dental_note") {
      const pdf = await renderDentalNotePdf(e);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="nota-dental-${e.occurredAt.slice(0, 10)}-${e.id}.pdf"`);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.end(pdf);
      return;
    }
    if (e.type === "lab_order") {
      const pdf = await renderLabOrderPdf(e);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="orden-laboratorio-${e.occurredAt.slice(0, 10)}-${e.id}.pdf"`);
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.end(pdf);
      return;
    }
    const store = getRecordStore();
    const correctedBy = e.amendedByEntryIds.length ? await store.get(e.amendedByEntryIds[e.amendedByEntryIds.length - 1]!) : null;
    const corrects = e.amendsEntryId ? await store.get(e.amendsEntryId) : null;
    const pdf = await renderPrescriptionPdf(e, { correctedBy, corrects });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="receta-${e.occurredAt.slice(0, 10)}-${e.id}.pdf"`);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(pdf);
  })().catch(next);
});

/** Attachment download. */
recordFilesRouter.get("/:entryId/attachments/:attId", anyAccount, (req, res, next) => {
  (async () => {
    const e = await entryForViewer(req, res);
    if (!e) return;
    const att = e.attachments.find((a) => a.id === req.params.attId);
    const file = att ? await getRecordStore().getAttachment(att.id) : null;
    if (!att || !file || file.entryId !== e.id) {
      return fail(res, { status: 404, code: "ATTACHMENT_NOT_FOUND", error: "No encontramos ese archivo." });
    }
    if (!(await audit(req, res, "record.attachment_view", e.patientId, `attachment:${att.id}`))) return;
    res.setHeader("Content-Type", file.mimeType);
    res.setHeader("Content-Disposition", `attachment; filename="${file.fileName.replace(/[^\w.\- ]/g, "_")}"`);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.end(file.data);
  })().catch(next);
});

/* ------------------------------------------------------------------ */
/* Pharmacy: mark a prescription dispensed ("Despachada")              */
/* ------------------------------------------------------------------ */

const FULFILL_REFUSED: Record<string, (e: RecordEntry | null) => Fail> = {
  ENTRY_NOT_FOUND: () => ({ status: 404, code: "ENTRY_NOT_FOUND", error: "No encontramos esa receta." }),
  NOT_A_PRESCRIPTION: () => ({ status: 400, code: "NOT_A_PRESCRIPTION", error: "Solo las recetas se pueden despachar." }),
  PRESCRIPTION_CORRECTED: () => ({
    status: 409,
    code: "PRESCRIPTION_CORRECTED",
    error: "Esta receta fue corregida por el médico: despacha la receta corregida.",
  }),
  ALREADY_DISPENSED: (e) => ({
    status: 409,
    code: "ALREADY_DISPENSED",
    error: `Esta receta ya fue despachada${e?.fulfilledByName ? ` por ${e.fulfilledByName}` : ""}${
      e?.fulfilledAt ? ` el ${formatDrDateTime(e.fulfilledAt, "es")}` : ""
    }`.replace(/\.?$/, "."),
  }),
};

/** Error for an order that can't be fulfilled. */
function labOrderRefusal(code: string, e: RecordEntry | null): Fail {
  switch (code) {
    case "ENTRY_NOT_FOUND":
      return { status: 404, code: "ENTRY_NOT_FOUND", error: "No encontramos esa orden." };
    case "NOT_A_PRESCRIPTION":
      return { status: 400, code: "NOT_A_LAB_ORDER", error: "Solo las órdenes de laboratorio se pueden procesar." };
    case "PRESCRIPTION_CORRECTED":
      return { status: 409, code: "LAB_ORDER_CORRECTED", error: "Esta orden fue corregida por el médico: procesa la orden corregida." };
    default:
      return {
        status: 409,
        code: "ALREADY_PROCESSED",
        error: `Esta orden ya fue procesada${e?.fulfilledByName ? ` por ${e.fulfilledByName}` : ""}${
          e?.fulfilledAt ? ` el ${formatDrDateTime(e.fulfilledAt, "es")}` : ""
        }`.replace(/\.?$/, "."),
      };
  }
}

/** Shared with B4 signing (materialization runs the SAME checks as the direct call). */
/** Optional dispensed quantities: [{ index, quantity }] (index into the receta's medications). */
export function parseDispenseQuantities(raw: unknown, e: RecordEntry): { index: number; quantity: number }[] | Fail {
  if (raw === null) return [];
  const meds = (e.data as { medications?: unknown[] } | undefined)?.medications;
  const n = Array.isArray(meds) ? meds.length : 0;
  const invalid = bad("INVALID_QUANTITIES", "Las cantidades despachadas no son válidas.");
  if (!Array.isArray(raw) || raw.length > n) return invalid;
  const out: { index: number; quantity: number }[] = [];
  for (const it of raw as unknown[]) {
    const o = (it ?? {}) as Record<string, unknown>;
    const index = o.index;
    const quantity = o.quantity;
    if (!Number.isInteger(index) || (index as number) < 0 || (index as number) >= n) return invalid;
    if (!Number.isInteger(quantity) || (quantity as number) < 1 || (quantity as number) > 9999) return invalid;
    if (out.some((x) => x.index === index)) return invalid;
    out.push({ index: index as number, quantity: quantity as number });
  }
  return out;
}

/** Pharmacy or laboratory marks a prescription or order as fulfilled. */
export function fulfillRecordHandler(req: Request, res: Response): Promise<void> {
  return (async () => {
    const { sub, role } = req.auth!;
    const key = `${role}:${sub}`;
    if (recordAddLimiter.isLimited(key)) {
      sendRateLimited(res, recordAddLimiter.retryAfterSeconds(key), "Demasiadas acciones seguidas. Espera unos minutos.");
      return;
    }
    // Same checks as viewing it: verified + paying pharmacy, looked-up patient.
    const e = await entryForViewer(req, res);
    if (!e) return;
    // Pharmacies dispense prescriptions; laboratories process lab orders (never the other way).
    const wanted = role === "laboratory" ? "lab_order" : "prescription";
    const isOrder = wanted === "lab_order";
    const refused = (code: string, entry: RecordEntry | null) => fail(res, isOrder ? labOrderRefusal(code, entry) : FULFILL_REFUSED[code]!(entry));
    const quick =
      e.type !== wanted
        ? "NOT_A_PRESCRIPTION"
        : e.fulfilledAt
          ? "ALREADY_DISPENSED"
          : !(isOrder ? isProcessable(e) : isDispensable(e))
            ? "PRESCRIPTION_CORRECTED"
            : null;
    if (quick) return refused(quick, e);
    // Labs may leave a link to their own results portal (+ access code / note). Optional.
    let labResults: LabResultsLink | null = null;
    if (isOrder) {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const str = (v: unknown) => (typeof v === "string" ? v.trim() : v == null ? "" : null);
      const rawUrl = str(b.resultsUrl);
      const code = str(b.accessCode);
      const note = str(b.note);
      if (rawUrl === null || code === null || note === null) return fail(res, bad("INVALID_RESULTS", "Los datos del resultado no son válidos."));
      const url = rawUrl ? normalizeLabResultsUrl(rawUrl) : null;
      if (rawUrl && !url) return fail(res, bad("INVALID_RESULTS_URL", "El enlace debe empezar con https:// y ser una dirección web válida."));
      if (code.length > LAB_RESULTS_CODE_MAX) return fail(res, bad("INVALID_RESULTS", `El código de acceso admite hasta ${LAB_RESULTS_CODE_MAX} caracteres.`));
      if (note.length > LAB_RESULTS_NOTE_MAX) return fail(res, bad("INVALID_RESULTS", `La nota admite hasta ${LAB_RESULTS_NOTE_MAX} caracteres.`));
      if (url || code || note) labResults = { url, accessCode: code || null, note: note || null };
    }
    // Pharmacies may record how much of each medication they dispensed (optional, additive).
    let quantities: { index: number; quantity: number }[] | undefined;
    if (!isOrder && (req.body as Record<string, unknown> | undefined)?.quantities !== undefined) {
      const q = parseDispenseQuantities((req.body as Record<string, unknown>).quantities, e);
      if (!Array.isArray(q)) return fail(res, q);
      quantities = q;
    }
    const f = getFacility(sub)!;
    recordAddLimiter.record(key);
    try {
      const updated = await getRecordStore().fulfill(
        e.id,
        { facilityId: f.id, name: f.name, at: new Date().toISOString(), labResults, ...(quantities?.length ? { quantities } : {}) },
        auditInput(req, isOrder ? "lab_order.fulfill" : "prescription.fulfill", e.patientId, `record:${e.id}`)
      );
      log.info({ actor: key, patientId: e.patientId, entryId: e.id }, isOrder ? "lab order processed" : "prescription dispensed");
      res.setHeader("Cache-Control", "no-store");
      res.json(updated);
    } catch (err) {
      if (err instanceof FulfillError) return refused(err.code, err.entry);
      log.error({ err: { message: (err as Error)?.message }, actor: key }, "dispense failed (not marked, not logged)");
      fail(res, LOG_FAILED);
    }
  })();
}
/** Marks an entry fulfilled. */
recordFilesRouter.post("/:entryId/fulfill", requireRoles("pharmacy", "laboratory"), (req, res, next) => {
  fulfillRecordHandler(req, res).catch(next);
});
