/**
 * EMR (expediente médico) — shared types and rules.
 *
 * Phase 1: patient / pharmacy / laboratory accounts, cédula lookup, access log.
 * Phase 2+ (types below already fixed so the data model fits): typed, color-coded
 * record entries with a "signed by" line, date and attachments.
 */
import type { DentalImageKind, DentalProcedure, DentalTooth } from "./dental";
import type { InsurancePolicy } from "./insurance";

/* ------------------------------------------------------------------ */
/* Roles                                                               */
/* ------------------------------------------------------------------ */

/** Every login type. `admin` stays hidden (entered through the doctor portal). */
export type AccountRole = "patient" | "doctor" | "pharmacy" | "laboratory" | "admin";

/** Pharmacies and laboratories share one account table (`facilities`). */
export type FacilityKind = "pharmacy" | "laboratory";
/** Facility kinds. */
export const FACILITY_KINDS: readonly FacilityKind[] = ["pharmacy", "laboratory"] as const;

/** True for a facility kind. */
export function isFacilityKind(v: unknown): v is FacilityKind {
  return v === "pharmacy" || v === "laboratory";
}

/** Roles that may look a patient up by cédula (and, in phase 2, open the record). */
export const PATIENT_LOOKUP_ROLES: readonly AccountRole[] = ["doctor", "pharmacy", "laboratory"] as const;

/** Roles that may look up patients by cédula. */
export function canLookupPatients(role: string | null | undefined): boolean {
  return (PATIENT_LOOKUP_ROLES as readonly string[]).includes(String(role));
}

/* ------------------------------------------------------------------ */
/* Cédula                                                              */
/* ------------------------------------------------------------------ */

export const CEDULA_DIGITS = 11;

/**
 * Dominican cédula: 11 digits, written ###-#######-#. Accepts either form (spaces
 * or dashes anywhere) and returns the 11 digits, or null when it isn't a cédula.
 * Stored normalized (digits only), unique per patient.
 */
export function normalizeCedula(raw: unknown): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const s = String(raw).trim();
  if (!s || s.length > 20) return null;
  if (!/^[\d\s-]+$/.test(s)) return null;
  const digits = s.replace(/\D/g, "");
  if (digits.length !== CEDULA_DIGITS) return null;
  if (/^0{11}$/.test(digits)) return null;
  return digits;
}

/** 00112345678 → 001-1234567-8 */
export function formatCedula(digits: string): string {
  const d = String(digits).replace(/\D/g, "");
  if (d.length !== CEDULA_DIGITS) return d;
  return `${d.slice(0, 3)}-${d.slice(3, 10)}-${d.slice(10)}`;
}

/** For logs and lists: only the last 4 digits survive (***-****567-8). */
export function maskCedula(value: string): string {
  const d = String(value).replace(/\D/g, "");
  if (d.length < 4) return "***";
  const last = d.slice(-4);
  return `***-****${last.slice(0, 3)}-${last.slice(3)}`;
}

/**
 * Check digit (JCE, Luhn-style with weights 1,2,1,2…). Patient self sign-up only
 * checks the format (some older cédulas fail it); a doctor creating a profile on
 * the patient's behalf must pass it (typos there would lock the patient out).
 */
export function cedulaCheckDigitOk(digits: string): boolean {
  const d = String(digits);
  if (!/^\d{11}$/.test(d)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let n = Number(d[i]) * (i % 2 === 0 ? 1 : 2);
    if (n > 9) n -= 9;
    sum += n;
  }
  return (10 - (sum % 10)) % 10 === Number(d[10]);
}

/* ------------------------------------------------------------------ */
/* Claim / recovery codes                                              */
/* ------------------------------------------------------------------ */

/** No 0/O, 1/I/L or U: easy to read aloud and copy from paper. */
export const RECOVERY_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
/** Claim code length. */
export const RECOVERY_CODE_LENGTH = 10;
/** Claim code lifetime in days. */
export const RECOVERY_CODE_TTL_DAYS = 30;

/** "abcde-fghij" / "ABCDE FGHIJ" → "ABCDEFGHIJ", or null when it can't be a code. */
export function normalizeRecoveryCode(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 40) return null;
  const s = raw.toUpperCase().replace(/[\s-]/g, "");
  if (s.length !== RECOVERY_CODE_LENGTH) return null;
  for (const ch of s) if (!RECOVERY_CODE_ALPHABET.includes(ch)) return null;
  return s;
}

/** "ABCDEFGHIJ" → "ABCDE-FGHIJ" */
export function formatRecoveryCode(code: string): string {
  const c = String(code);
  return c.length === RECOVERY_CODE_LENGTH ? `${c.slice(0, 5)}-${c.slice(5)}` : c;
}

/** POST /patients/:id/recovery-code (doctor): shown ONCE, never stored in clear. */
export type RecoveryCodeResult = {
  /** Formatted XXXXX-XXXXX. */
  code: string;
  expiresAt: string;
  patientName: string;
  /** Formatted cédula (the doctor already looked it up). */
  cedula: string;
  /** "claim" when the profile isn't claimed yet; "recovery" otherwise. */
  purpose: "claim" | "recovery";
};

/** POST /auth/patient/claim/verify: the code is valid (nothing changed yet). */
export type ClaimCodeCheck = { ok: true; purpose: "claim" | "recovery"; reservationToken: string; expiresAt: string };

/* ------------------------------------------------------------------ */
/* RNC (pharmacies / laboratories)                                     */
/* ------------------------------------------------------------------ */

/**
 * RNC: 9 digits for a company (written 1-01-12345-6), or the owner's 11-digit
 * cédula for a sole proprietor. Format only (the admin checks it on DGII's
 * public RNC lookup before approving). Returns the digits, or null.
 */
export function normalizeRnc(raw: unknown): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const s = String(raw).trim();
  if (!s || s.length > 20 || !/^[\d\s-]+$/.test(s)) return null;
  const d = s.replace(/\D/g, "");
  if (d.length !== 9 && d.length !== 11) return null;
  if (/^0+$/.test(d)) return null;
  return d;
}

/** 101123456 → 1-01-12345-6; 11 digits → ###-#######-#. */
export function formatRnc(digits: string | null | undefined): string {
  const d = String(digits ?? "").replace(/\D/g, "");
  if (d.length === 9) return `${d.slice(0, 1)}-${d.slice(1, 3)}-${d.slice(3, 8)}-${d.slice(8)}`;
  if (d.length === 11) return formatCedula(d);
  return d;
}

/** RNC (9 digits, company) or cédula (11, person). */
export function rncKind(digits: string | null | undefined): "company" | "person" | null {
  const d = String(digits ?? "").replace(/\D/g, "");
  return d.length === 9 ? "company" : d.length === 11 ? "person" : null;
}

/** Public DGII page where the admin checks an RNC / cédula (no deep link available). */
export const DGII_RNC_LOOKUP_URL = "https://dgii.gov.do/app/WebApps/ConsultasWeb2/ConsultasWeb/consultas/rnc.aspx";

/** Admin "Establecimientos" list row. */
export type AdminFacilityRow = {
  id: string;
  kind: FacilityKind;
  name: string;
  email: string;
  address: string;
  city: string | null;
  phone: string;
  /** Digits + formatted. */
  rnc: string | null;
  rncFormatted: string | null;
  rncKind: "company" | "person" | null;
  registroMercantil: string | null;
  /** Habilitación de Salud Pública (MISPAS) — required. */
  licenseNumber: string | null;
  verificationStatus: string;
  verificationNote: string | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
  /** Phase 4: the habilitación verification is valid until this instant (end of the chosen day, DR time). */
  licenseVerifiedUntil: string | null;
  /** Verified but past licenseVerifiedUntil: no access until the admin renews it. */
  licenseExpired: boolean;
  subscriptionStatus: FacilitySubscriptionStatus;
  /** RNC + habilitación MISPAS on file (both required to approve). */
  canApprove: boolean;
  createdAt: string;
};

/* ------------------------------------------------------------------ */
/* Account DTOs                                                        */
/* ------------------------------------------------------------------ */

export const BLOOD_TYPES = ["O+", "O-", "A+", "A-", "B+", "B-", "AB+", "AB-"] as const;
/** Blood type. */
export type BloodType = (typeof BLOOD_TYPES)[number];

/** What a patient sees about themself (GET /patients/me). Never public. */
export type PatientSelf = {
  id: string;
  role: "patient";
  email: string;
  /** Formatted ###-#######-# (own data only). */
  cedula: string;
  name: string;
  phone: string | null;
  /** YYYY-MM-DD */
  birthDate: string | null;
  photoUrl: string | null;
  /** View-only medical bio (edited by doctors in phase 2). */
  bloodType: string | null;
  medicalConditions: string[];
  allergies: string[];
  /** Medicamentos continuos (chronic / long-term medications). */
  continuousMedications: string[];
  /** Seguro médico: [principal, secundario?]. */
  insurances: InsurancePolicy[];
  createdAt: string;
};

/** What a doctor / pharmacy / lab gets from a cédula lookup. */
export type PatientLookupResult = {
  id: string;
  name: string;
  /** Formatted cédula they searched with. */
  cedula: string;
  photoUrl: string | null;
  birthDate: string | null;
  age: number | null;
  bloodType: string | null;
  medicalConditions: string[];
  allergies: string[];
  continuousMedications: string[];
  /** Seguro médico (principal first). Basic info: also visible to pharmacies and labs, read-only. */
  insurances: InsurancePolicy[];
  /** Last medical-bio change ("Actualizado por Dr. X"), when known. */
  bioUpdatedAt: string | null;
  bioUpdatedByName: string | null;
  /** False while the profile was created by a doctor and the patient hasn't claimed it. */
  claimed: boolean;
  /** Set when this patient is a dependent (menor de 18). */
  dependent?: DependentInfo | null;
  /** Doctors only: this patient's dependents. */
  dependents?: DependentSummary[];
};

/** POST /patients/unclaimed (doctor): create a "no reclamado" profile. */
export type CreateUnclaimedPatientInput = {
  cedula: string;
  name: string;
  /** YYYY-MM-DD */
  birthDate: string;
  /** Required (one of the basics). */
  phone: string;
  /** Optional photo (base64, no data: prefix). JPG / PNG / WebP ≤ 5 MB, checked by magic bytes. */
  photoBase64?: string | null;
  /** Optional seguro médico (principal first, max 2). */
  insurances?: InsurancePolicy[];
  /** The doctor confirmed name + date of birth with the patient. Must be true. */
  confirmed: true;
};

/** "Historial" of a doctor / pharmacy / lab: patients they looked up. */
export type PatientLookupHistoryItem = {
  patientId: string;
  name: string;
  /** Masked: the full cédula is only shown again after a new lookup (logged). */
  cedulaMasked: string;
  photoUrl: string | null;
  lastViewedAt: string;
  views: number;
};

/** Facility subscription status. */
export type FacilitySubscriptionStatus = "none" | "active" | "past_due" | "canceled";

/** Facility's own profile. */
export type FacilitySelf = {
  id: string;
  role: FacilityKind;
  kind: FacilityKind;
  email: string;
  name: string;
  rnc: string | null;
  address: string;
  city: string | null;
  phone: string;
  /** Registro Mercantil (optional). */
  registroMercantil: string | null;
  /** Habilitación de Salud Pública (MISPAS), required at sign-up (legacy rows may lack it). Stored in the `licenseNumber` column. */
  licenseNumber: string | null;
  /**
   * pending | verified | rejected (none only for legacy rows). An admin checks the
   * RNC on DGII and approves; until then the account can't search patients or
   * add / dispense anything.
   */
  verificationStatus: string;
  /** Reason shown to the facility when rejected / revoked. */
  verificationNote: string | null;
  verifiedAt: string | null;
  /** Phase 4: the admin's verification is valid until this instant (null = legacy, no expiry). */
  licenseVerifiedUntil: string | null;
  /** Verified but past licenseVerifiedUntil: Buscar Paciente is blocked until the admin renews it. */
  licenseExpired: boolean;
  photoUrl: string | null;
  subscriptionStatus: FacilitySubscriptionStatus;
  subscriptionRenewsAt: string | null;
  subscriptionCancelAtPeriodEnd: boolean;
  createdAt: string;
};

/** Facility billing state. */
export type FacilityBillingStatus = {
  mode: "fake" | "stripe" | "azul" | "handypay";
  kind: FacilityKind;
  subscriptionStatus: FacilitySubscriptionStatus;
  subscriptionRenewsAt: string | null;
  /** Monthly price for this location, in DOP. */
  planAmountDop: number;
  /** True when the account may use Buscar Paciente (active plan AND verified). */
  canLookupPatients: boolean;
  /** Paying (active, or past_due within the grace period). */
  hasActivePlan: boolean;
  /** Admin-approved (RNC checked on DGII + habilitación MISPAS) and not expired. */
  verified: boolean;
  /** Phase 4: end of the verified period (null = legacy, no expiry). */
  licenseVerifiedUntil: string | null;
  /** Approved once, but the verification expired: renew it with the admin. */
  licenseExpired: boolean;
  /** Free plan for now ("hasta previo aviso"): nothing to pay. Absent on older APIs. */
  freeMode?: boolean;
};

/**
 * Phase 4: the facility's admin verification is current — approved and, when an
 * expiry date was set, not past it. (A null expiry = legacy row, no expiry.)
 */
export function isFacilityVerificationCurrent(
  f: { verificationStatus: string; licenseVerifiedUntil?: string | null },
  now: Date = new Date()
): boolean {
  if (f.verificationStatus !== "verified") return false;
  if (!f.licenseVerifiedUntil) return true;
  const until = Date.parse(f.licenseVerifiedUntil);
  return Number.isFinite(until) && until > now.getTime();
}

/** Approved once but past the expiry date. */
export function isFacilityLicenseExpired(
  f: { verificationStatus: string; licenseVerifiedUntil?: string | null },
  now: Date = new Date()
): boolean {
  return f.verificationStatus === "verified" && !isFacilityVerificationCurrent(f, now);
}

/**
 * Admin picks the expiry as a calendar day (YYYY-MM-DD, Dominican time): valid
 * through the END of that day (23:59:59.999 at UTC-4 = next day 03:59:59.999Z).
 * Returns the ISO instant, or null when the value is not a valid date.
 */
export function facilityLicenseUntilFromDay(day: unknown): string | null {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return new Date(Date.UTC(y, m - 1, d + 1, 3, 59, 59, 999)).toISOString();
}

/** Phase 4: in-app alerts for pharmacies / labs (e.g. a dispensed receta was voided). */
export type FacilityAlertKind = "prescription_voided";

/** Alert to a facility (e.g. voided prescription). */
export type FacilityAlert = {
  id: string;
  facilityId: string;
  kind: FacilityAlertKind;
  /** Patient to contact (name + masked cédula only; open the record with a logged lookup). */
  patientId: string;
  patientName: string;
  patientCedulaMasked: string;
  /** The dispensed (now voided) prescription and the correction that replaces it. */
  entryId: string;
  correctionEntryId: string;
  /** e.g. "Amoxicilina 500 mg" (original) → correction title. */
  originalTitle: string;
  correctionTitle: string;
  doctorName: string;
  dispensedAt: string | null;
  createdAt: string;
  readAt: string | null;
};

/** Account login response. */
export type AccountAuthResponse =
  | { token: string; role: "patient"; patient: PatientSelf }
  | { token: string; role: FacilityKind; facility: FacilitySelf };

/* ------------------------------------------------------------------ */
/* Billing (facilities)                                                */
/* ------------------------------------------------------------------ */

/** RD$2,000 per month PER LOCATION (each location = one account). */
export const PHARMACY_PLAN_MONTHLY_AMOUNT_DOP = 2000;
/** Lab price: RD$2,000 / month per location (confirmed by Rafael; env LAB_PLAN_MONTHLY_AMOUNT_DOP overrides). */
export const LAB_PLAN_MONTHLY_AMOUNT_DOP_DEFAULT = PHARMACY_PLAN_MONTHLY_AMOUNT_DOP;

/** Stripe lookup keys of facility plans. */
export const FACILITY_PLAN_STRIPE_LOOKUP_KEYS: Record<FacilityKind, string> = {
  pharmacy: "pharmacy_plan_monthly_dop_2000",
  laboratory: "lab_plan_monthly_dop",
};

/* ------------------------------------------------------------------ */
/* Access log                                                          */
/* ------------------------------------------------------------------ */

export type AccessLogAction =
  /** Cédula lookup that found a patient. */
  | "patient.lookup"
  /** Cédula lookup that found nobody (patientId null). */
  | "patient.lookup_miss"
  /** Phase 2: */
  | "record.view"
  | "record.add"
  | "record.print"
  | "record.attachment_view"
  | "patient.bio_update"
  /** Seguro médico changed (patient or doctor); old → new with the policy number masked. */
  | "patient.insurance_update"
  /** Phase 3: */
  | "prescription.fulfill"
  /** Phase 4: a correction voided a dispensed receta (the pharmacy was alerted). */
  | "prescription.void"
  /** Phase 4: the pharmacy acknowledged a voided-receta alert. */
  | "facility.alert_read"
  /** Patient header tags (allergy / continuous medication / condition), doctors only. */
  | "patient.tag_add"
  | "patient.tag_remove"
  /** A doctor created a "no reclamado" profile on the patient's behalf. */
  | "patient.create"
  /** A doctor generated a claim / recovery code (replaces any previous one). */
  | "patient.recovery_code"
  /** The patient claimed a doctor-created profile with the code (actor = patient). */
  | "patient.claim"
  /** A claimed patient recovered access with the code: new email/password, old sessions revoked. */
  | "patient.recover"
  /** Admin verification decisions (patientId null). */
  | "facility.verify"
  | "facility.reject"
  | "doctor.verify"
  | "doctor.reject"
  /** The admin opened the access-log (audit) screen; patientId set when filtered by a patient's cédula. */
  | "admin.audit_view"
  /** Dependientes (menores de 18): a guardian edited the dependent / migrated it to a regular account. */
  | "dependent.update"
  | "lab_order.fulfill"
  | "dependent.migrate"
  /** Admin Usuarios: opened a user's detail / ran a search, edited contact data, sent a password reset (entity carries old → new, cédula masked). */
  | "admin.user_view"
  | "admin.user_edit"
  | "admin.user_reset"
  /** Admin deleted a user completely (entity: id, role, counts, masked values only). */
  | "admin.user_delete"
  /** A doctor referred this patient to another doctor (entity: referral:<id>:to:<doctorId>). */
  | "referral.send"
  /**
   * The receiving doctor of a referral (entity: referral:<id>:from:<doctorId>). Grants
   * that doctor access to the patient's record, like a cédula lookup.
   */
  | "referral.received";

/** Access-log row with names resolved (admin audit screen / patient "Quién vio mi historial"). */
export type AccessLogView = {
  id: string;
  actorType: AccountRole;
  actorId: string;
  actorName: string;
  /** Consultorio / farmacia / laboratorio name when known. */
  actorInstitution: string | null;
  action: AccessLogAction;
  entity: string | null;
  /** Human detail, e.g. "Referido por Dr. X" for referral rows. */
  detail?: string | null;
  createdAt: string;
  /** Admin screen only. */
  patientId?: string | null;
  patientName?: string | null;
  patientCedula?: string | null;
};

/** Page of access-log entries. */
export type AccessLogPage = { items: AccessLogView[]; total: number; page: number; pageSize: number };

/** Stored access-log entry. */
export type AccessLogEntry = {
  id: string;
  actorType: AccountRole;
  actorId: string;
  patientId: string | null;
  action: AccessLogAction;
  /** e.g. "patient:<id>", "record:<id>" */
  entity: string | null;
  ipHash: string | null;
  userAgent: string | null;
  createdAt: string;
};

/* ------------------------------------------------------------------ */
/* Phase 2: record entries                                             */
/* ------------------------------------------------------------------ */

export type RecordEntryType =
  | "note"
  | "medical_procedure"
  | "dental_procedure"
  | "dental_note"
  | "dental_images"
  | "prescription"
  | "lab_order"
  | "lab_result"
  | "vaccination";

/** Display / picker order. */
export const RECORD_ENTRY_TYPE_ORDER: readonly RecordEntryType[] = [
  "note",
  "medical_procedure",
  "dental_procedure",
  "dental_note",
  "dental_images",
  "prescription",
  "lab_order",
  "lab_result",
  "vaccination",
] as const;

/** True for a record entry type. */
export function isRecordEntryType(v: unknown): v is RecordEntryType {
  return typeof v === "string" && (RECORD_ENTRY_TYPE_ORDER as readonly string[]).includes(v);
}

/**
 * Color-coded, expandable entries. Prescriptions (recetas) are brand blue. A
 * dispensed prescription will also show "Despachada por X" (phase 3, teal).
 */
export const RECORD_ENTRY_TYPES: Record<
  RecordEntryType,
  { labelEs: string; labelEn: string; color: string }
> = {
  note: { labelEs: "Nota médica", labelEn: "Medical note", color: "#93c5fd" },
  medical_procedure: { labelEs: "Procedimiento médico", labelEn: "Medical procedure", color: "#86efac" },
  dental_procedure: { labelEs: "Procedimiento dental", labelEn: "Dental procedure", color: "#f9a8d4" },
  dental_note: { labelEs: "Nota dental", labelEn: "Dental note", color: "#67e8f9" },
  dental_images: { labelEs: "Imágenes dentales", labelEn: "Dental images", color: "#a5b4fc" },
  prescription: { labelEs: "Receta", labelEn: "Prescription", color: "#3b82f6" },
  lab_order: { labelEs: "Orden de laboratorio", labelEn: "Lab order", color: "#c4b5fd" },
  lab_result: { labelEs: "Resultado de laboratorio", labelEn: "Lab result", color: "#9ca3af" },
  vaccination: { labelEs: "Vacuna", labelEn: "Vaccination", color: "#fde047" },
};
/** Color of a dispensed prescription. */
export const PRESCRIPTION_DISPENSED_COLOR = "#5eead4";

/**
 * Who may see / add which entry types (enforced by the API). Nobody edits or
 * deletes entries: corrections are new entries that point at the original
 * (amendsEntryId), so the record is append-only.
 *
 * Pharmacy: ONLY prescriptions plus basic patient info (confirmed by Rafael).
 * Laboratory: ONLY lab orders (órdenes) and lab results plus basic patient info; adds ONLY
 * lab results and marks an order "Procesada" once.
 * Doctor (verified exequátur + active plan): any type, and edits the medical bio.
 * Patient: own full record, read-only.
 */
export const RECORD_PERMISSIONS: Record<
  Exclude<AccountRole, "admin">,
  {
    view: readonly RecordEntryType[] | "all" | "own";
    add: readonly RecordEntryType[];
    fulfillPrescriptions: boolean;
    /** Laboratories mark a lab order "Procesada" (once). */
    fulfillLabOrders: boolean;
    editMedicalBio: boolean;
  }
> = {
  patient: { view: "own", add: [], fulfillPrescriptions: false, fulfillLabOrders: false, editMedicalBio: false },
  doctor: {
    view: "all",
    add: ["note", "medical_procedure", "dental_procedure", "dental_note", "dental_images", "prescription", "lab_order", "lab_result", "vaccination"],
    fulfillPrescriptions: false,
    fulfillLabOrders: false,
    editMedicalBio: true,
  },
  pharmacy: { view: ["prescription"], add: [], fulfillPrescriptions: true, fulfillLabOrders: false, editMedicalBio: false },
  laboratory: { view: ["lab_order", "lab_result"], add: ["lab_result"], fulfillPrescriptions: false, fulfillLabOrders: true, editMedicalBio: false },
};

/** Entry permissions of a role. */
function permsFor(role: string | null | undefined) {
  return role && role in RECORD_PERMISSIONS ? RECORD_PERMISSIONS[role as Exclude<AccountRole, "admin">] : null;
}

/** May `role` see entries of `type`? (patients: only inside their own record) */
export function canViewEntryType(role: string | null | undefined, type: RecordEntryType): boolean {
  const p = permsFor(role);
  if (!p) return false;
  if (p.view === "all" || p.view === "own") return true;
  return p.view.includes(type);
}

/** Whether a role may add an entry type. */
export function canAddEntryType(role: string | null | undefined, type: RecordEntryType): boolean {
  const p = permsFor(role);
  return Boolean(p && p.add.includes(type));
}

/** Entry types a role may add. */
export function addableEntryTypes(role: string | null | undefined): RecordEntryType[] {
  const p = permsFor(role);
  return p ? RECORD_ENTRY_TYPE_ORDER.filter((t) => p.add.includes(t)) : [];
}

/** Only doctors edit the medical bio. */
export function canEditMedicalBio(role: string | null | undefined): boolean {
  return Boolean(permsFor(role)?.editMedicalBio);
}

/* ---- Entry limits (API validates; SPA mirrors) ---- */

export const RECORD_LIMITS = {
  title: 160,
  body: 8000,
  field: 200,
  instructions: 500,
  diagnosis: 500,
  medications: 20,
  attachments: 5,
  /** Per file (PDF / JPEG / PNG / WebP), checked by magic bytes. */
  attachmentBytes: 5 * 1024 * 1024,
  /** All files of one entry together. */
  attachmentTotalBytes: 15 * 1024 * 1024,
  bioItems: 20,
  bioItem: 80,
} as const;

/** Allowed attachment types. */
export const RECORD_ATTACHMENT_MIME = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
/** Attachment MIME type. */
export type RecordAttachmentMime = (typeof RECORD_ATTACHMENT_MIME)[number];

/* ---- Type-specific structured data (entry.data) ---- */

/** One line of a Dominican prescription. */
export type PrescriptionMedication = {
  /** Nombre (genérico y/o comercial) */
  name: string;
  /** Concentración, e.g. "500 mg" */
  concentration: string;
  /** Forma farmacéutica, e.g. "Tableta" */
  form: string;
  /** Dosis, e.g. "1 tableta" */
  dose: string;
  /** Frecuencia, e.g. "cada 8 horas" */
  frequency: string;
  /** Duración, e.g. "7 días" */
  duration: string;
  /** Cantidad a despachar, e.g. "21 tabletas" */
  quantity: string;
  /** Indicaciones, e.g. "Tomar con alimentos" */
  instructions: string;
};

/** Fields of a prescribed medication. */
export const PRESCRIPTION_MEDICATION_FIELDS: readonly (keyof PrescriptionMedication)[] = [
  "name",
  "concentration",
  "form",
  "dose",
  "frequency",
  "duration",
  "quantity",
  "instructions",
] as const;

/** Required on every medication line (instructions are optional). */
export const PRESCRIPTION_MEDICATION_REQUIRED: readonly (keyof PrescriptionMedication)[] = [
  "name",
  "concentration",
  "form",
  "dose",
  "frequency",
  "duration",
  "quantity",
] as const;

/**
 * Everything printed on the prescription, frozen at signing time (a later change
 * to the doctor's profile or the patient's data never alters a signed receta).
 */
export type PrescriptionData = {
  kind: "prescription";
  patient: {
    name: string;
    cedula: string;
    birthDate: string | null;
    age: number | null;
    /** Primary insurance at signing time (printed on the PDF when present). */
    insurance?: { insurerName: string; plan: string | null; policyNumber: string } | null;
  };
  prescriber: {
    name: string;
    specialty: string | null;
    exequatur: string | null;
    institutionName: string;
    institutionAddress: string;
    phone: string | null;
  };
  medications: PrescriptionMedication[];
  diagnosis: string | null;
};

/** Lab order urgencies. */
export const LAB_ORDER_URGENCIES = ["routine", "urgent", "stat"] as const;
/** Lab order urgency. */
export type LabOrderUrgency = (typeof LAB_ORDER_URGENCIES)[number];
/** Urgency labels. */
export const LAB_ORDER_URGENCY_LABELS: Record<LabOrderUrgency, { es: string; en: string }> = {
  routine: { es: "Rutina", en: "Routine" },
  urgent: { es: "Urgente", en: "Urgent" },
  stat: { es: "Inmediata (STAT)", en: "Immediate (STAT)" },
};
/** True for a known urgency. */
export function isLabOrderUrgency(v: unknown): v is LabOrderUrgency {
  return typeof v === "string" && (LAB_ORDER_URGENCIES as readonly string[]).includes(v);
}
/** Lab order limits. */
export const LAB_ORDER_LIMITS = { tests: 30, test: 200, reason: 500 } as const;

/** One requested test (e.g. "Hemograma completo"). */
export type LabOrderTest = { name: string };

/** Everything printed on the lab order, frozen at signing time. */
export type LabOrderData = {
  kind: "lab_order";
  patient: {
    name: string;
    cedula: string;
    birthDate: string | null;
    age: number | null;
    /** Primary insurance at signing time (printed on the PDF when present). */
    insurance?: { insurerName: string; plan: string | null; policyNumber: string } | null;
  };
  prescriber: PrescriptionData["prescriber"];
  tests: LabOrderTest[];
  /** Reason for the order / diagnóstico (required). */
  reason: string;
  urgency: LabOrderUrgency;
  fasting: boolean;
};

/** Nota dental: odontogram tags (FDI), procedure, diagnosis, plan. Frozen patient + doctor snapshot for the PDF. */
export type DentalNoteData = {
  kind: "dental_note";
  patient: { name: string; cedula: string; birthDate: string | null; age: number | null };
  prescriber: PrescriptionData["prescriber"];
  teeth: DentalTooth[];
  procedure: DentalProcedure;
  /** Required when procedure is "otro". */
  procedureOther: string | null;
  diagnosis: string | null;
  plan: string | null;
  /** YYYY-MM-DD, optional. */
  nextVisit: string | null;
};

/** Imágenes dentales: radiographs / photos (files are the entry's attachments), optional FDI teeth. Doctors only. */
export type DentalImagesData = {
  kind: "dental_images";
  patient: { name: string; cedula: string; birthDate: string | null; age: number | null };
  prescriber: PrescriptionData["prescriber"];
  imageKind: DentalImageKind;
  teeth: DentalTooth[];
};

/** Vaccination data. */
export type VaccinationData = { kind: "vaccination"; doseLabel: string | null; lot: string | null };

/* Clinical code suggestions (CIE-10 / LOINC / DSM-5): the doctor confirms each one; never added automatically. */
export type CodeSystem = "CIE-10" | "LOINC" | "DSM-5";
/** Code systems for suggestions. */
export const CODE_SYSTEMS: readonly CodeSystem[] = ["CIE-10", "LOINC", "DSM-5"] as const;
/** True for a code system. */
export function isCodeSystem(v: unknown): v is CodeSystem {
  return typeof v === "string" && (CODE_SYSTEMS as readonly string[]).includes(v);
}
/** A confirmed code. `code` is canonical (CIE-10 / DSM-5 with the dot: "J00", "E11.9"; LOINC "718-7"). */
export type CodedItem = { system: CodeSystem; code: string; display: string };
/** Most codes one entry can carry. */
export const CODED_ITEMS_MAX = 10;
/** Codes are only attachable to the free-text clinical entries. */
export const CODEABLE_ENTRY_TYPES: readonly RecordEntryType[] = ["note", "medical_procedure", "dental_procedure", "dental_note"] as const;

/** Structured data of an entry. */
export type RecordEntryData = (PrescriptionData | LabOrderData | DentalNoteData | DentalImagesData | VaccinationData | { kind: "basic" }) & {
  /** Codes the doctor confirmed under the comment (resolved server-side from the bundled lists). */
  codes?: CodedItem[];
};

/** Attachment metadata. */
export type RecordAttachmentMeta = { id: string; fileName: string; mimeType: string; byteSize: number };

/** Entry as returned to the SPA. */
export type RecordEntry = {
  id: string;
  patientId: string;
  type: RecordEntryType;
  title: string;
  body: string;
  occurredAt: string;
  authorType: AccountRole;
  authorId: string;
  /** Name for the "Firmado por …" line (snapshot at signing time). */
  signedByName: string;
  /** "Exequátur 1234" (doctors) / "Habilitación MISPAS X" or "RNC 1-01-12345-6" (labs), snapshot. */
  signedByCredential: string | null;
  institution: string | null;
  data: RecordEntryData;
  attachments: RecordAttachmentMeta[];
  /** This entry corrects an earlier one. */
  amendsEntryId: string | null;
  /** Later corrections of this entry (ids, oldest first). */
  amendedByEntryIds: string[];
  /** Prescriptions: dispensed ("Despachada") once by a pharmacy — when, which branch, its name. */
  fulfilledAt: string | null;
  fulfilledByFacilityId: string | null;
  fulfilledByName: string | null;
  /** Lab orders: what the lab left when processing it (link to its own results portal; no files are stored). */
  labResults?: LabResultsLink | null;
  createdAt: string;
};

/** Left by a laboratory when it marks a lab order "Procesada". */
export type LabResultsLink = { url: string | null; accessCode: string | null; note: string | null };

/** Max lab results URL length. */
export const LAB_RESULTS_URL_MAX = 500;
/** Max lab results code length. */
export const LAB_RESULTS_CODE_MAX = 100;
/** Max lab results note length. */
export const LAB_RESULTS_NOTE_MAX = 500;

/** Valid results-portal link: absolute https URL with a host, no credentials. Returns the normalized URL or null. */
export function normalizeLabResultsUrl(raw: string): string | null {
  const v = raw.trim();
  if (!v || v.length > LAB_RESULTS_URL_MAX || /\s/.test(v)) return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !u.hostname.includes(".") || u.username || u.password) return null;
  return u.toString();
}

/** GET /patients/:id/record (and /patients/me/record). */
export type PatientRecordView = {
  patient: PatientLookupResult;
  /** Newest first (occurredAt, then createdAt). Already filtered for the viewer. */
  entries: RecordEntry[];
  /** "all", or the only types this viewer can see (pharmacy: prescriptions). */
  visibleTypes: RecordEntryType[] | "all";
  canAddTypes: RecordEntryType[];
  canEditBio: boolean;
  /** Pharmacy marks prescriptions dispensed; laboratory marks lab orders processed (verified + paying). */
  canFulfill: boolean;
  /** Doctors (verified + paying) add / remove the header tags; everyone else: read-only. */
  canEditTags: boolean;
  /** Who added / removed which tag, newest first (visible to everyone who sees the record). */
  tagHistory: PatientTagChange[];
};

/* ------------------------------------------------------------------ */
/* Patient header tags (allergies, continuous medications, conditions)  */
/* ------------------------------------------------------------------ */

export type PatientTagCategory = "allergy" | "medication" | "condition";
/** Patient tag categories. */
export const PATIENT_TAG_CATEGORIES: readonly PatientTagCategory[] = ["allergy", "medication", "condition"];

/** Patient field holding each tag category. */
export const PATIENT_TAG_FIELD: Record<PatientTagCategory, "allergies" | "continuousMedications" | "medicalConditions"> = {
  allergy: "allergies",
  medication: "continuousMedications",
  condition: "medicalConditions",
};

/** True for a tag category. */
export function isPatientTagCategory(v: unknown): v is PatientTagCategory {
  return typeof v === "string" && (PATIENT_TAG_CATEGORIES as readonly string[]).includes(v);
}

/** Trimmed, single-spaced tag text, or null when empty / too long (RECORD_LIMITS.bioItem). */
export function normalizePatientTag(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.replace(/\s+/g, " ").trim();
  if (!t || t.length > RECORD_LIMITS.bioItem) return null;
  return t;
}

/** Case-insensitive match (accents kept: "Sulfas" = "sulfas"). */
export function sameTag(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase("es") === b.trim().toLocaleLowerCase("es");
}

/** One add / remove of a header tag, by a doctor (append-only history). */
export type PatientTagChange = {
  id: string;
  patientId: string;
  category: PatientTagCategory;
  tag: string;
  action: "add" | "remove";
  doctorId: string;
  doctorName: string;
  createdAt: string;
};

/**
 * Phase 4: a prescription corrected AFTER it was dispensed is "Anulada" (voided):
 * the correction replaces it and is the one to dispense.
 */
export function isVoidedPrescription(e: Pick<RecordEntry, "type" | "fulfilledAt" | "amendedByEntryIds">): boolean {
  return e.type === "prescription" && Boolean(e.fulfilledAt) && e.amendedByEntryIds.length > 0;
}

/** May this lab order still be marked "Procesada"? (not yet processed, never corrected) */
export function isProcessable(e: Pick<RecordEntry, "type" | "fulfilledAt" | "amendedByEntryIds">): boolean {
  return e.type === "lab_order" && !e.fulfilledAt && e.amendedByEntryIds.length === 0;
}

/** May this prescription still be dispensed? (not yet dispensed, never corrected) */
export function isDispensable(e: Pick<RecordEntry, "type" | "fulfilledAt" | "amendedByEntryIds">): boolean {
  return e.type === "prescription" && !e.fulfilledAt && e.amendedByEntryIds.length === 0;
}

/** "Firmado por Dra. María Pérez, Exequátur 1234 — Clínica Abreu" */
export function signedByLine(e: Pick<RecordEntry, "signedByName" | "signedByCredential" | "institution">): string {
  const parts = [e.signedByName, e.signedByCredential].filter(Boolean).join(", ");
  return e.institution ? `${parts} — ${e.institution}` : parts;
}

/** Newest first; ties broken by creation time then id (stable). */
export function compareEntriesNewestFirst(
  a: Pick<RecordEntry, "occurredAt" | "createdAt" | "id">,
  b: Pick<RecordEntry, "occurredAt" | "createdAt" | "id">
): number {
  return (
    b.occurredAt.localeCompare(a.occurredAt) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)
  );
}

/** Split / trim / dedupe a bio list ("Diabetes, Hipertensión"). */
export function normalizeBioList(raw: unknown): string[] | null {
  const arr = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,\n]/) : null;
  if (!arr) return null;
  const out: string[] = [];
  for (const v of arr) {
    if (typeof v !== "string") return null;
    const t = v.trim().replace(/\s+/g, " ");
    if (!t) continue;
    if (t.length > RECORD_LIMITS.bioItem) return null;
    if (!out.some((o) => o.toLowerCase() === t.toLowerCase())) out.push(t);
  }
  return out.length > RECORD_LIMITS.bioItems ? null : out;
}

/** Whole years between birthDate (YYYY-MM-DD) and now; null when unknown. */
export function ageFromBirthDate(birthDate: string | null | undefined, now: Date = new Date()): number | null {
  if (!birthDate) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(birthDate);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  let age = now.getUTCFullYear() - y;
  const md = (now.getUTCMonth() + 1) * 100 + now.getUTCDate();
  if (md < mo * 100 + d) age -= 1;
  return age >= 0 && age < 150 ? age : null;
}

/* ------------------------------------------------------------------ */
/* Dependientes (menores de 18)                                        */
/* ------------------------------------------------------------------ */

/** A dependent becomes an adult (and can be migrated to a regular account) on the 18th birthday. */
export const DEPENDENT_ADULT_AGE = 18;

/**
 * Whole years of age on the Dominican calendar day of `now` (America/Santo_Domingo,
 * UTC-4 all year, no DST). The 18th birthday counts from 00:00 DR time that day —
 * not from UTC midnight, and not from the server's or browser's own time zone.
 */
export function drAgeFromBirthDate(birthDate: string | null | undefined, now: Date = new Date()): number | null {
  return ageFromBirthDate(birthDate, new Date(now.getTime() - 4 * 60 * 60 * 1000));
}

/** Under 18 on the Dominican calendar (a valid, non-future birth date is required). */
export function isDependentAge(birthDate: string | null | undefined, now: Date = new Date()): boolean {
  const age = drAgeFromBirthDate(birthDate, now);
  return age !== null && age < DEPENDENT_ADULT_AGE;
}

/** 18 or older on the Dominican calendar: "Migrar a cuenta común" becomes available. */
export function isMigratableAge(birthDate: string | null | undefined, now: Date = new Date()): boolean {
  const age = drAgeFromBirthDate(birthDate, now);
  return age !== null && age >= DEPENDENT_ADULT_AGE;
}

/** Dependent as listed to its guardian (patient profile) or to a doctor who opened the guardian. */
export type DependentSummary = {
  id: string;
  name: string;
  photoUrl: string | null;
  birthDate: string | null;
  age: number | null;
  /** Formatted cédula, or "" when the dependent has none (yet). */
  cedula: string;
  /** 18+ (DR calendar): the "Migrar a cuenta común" button may be shown. */
  canMigrate: boolean;
};

/** Present when the looked-up / opened patient IS a dependent. */
export type DependentInfo = {
  guardianKind: "patient" | "doctor";
  guardianName: string | null;
  /** Tutor patient id (doctor view links to the tutor's record); null for legacy tutor-less dependents. */
  guardianPatientId?: string | null;
  /** 18+ AND this viewer may migrate it (its guardian patient, or the doctor who created it). */
  canMigrate: boolean;
};

/** POST /patients/me/dependents · POST /patients/:id/dependents · POST /patients/dependents */
export type CreateDependentInput = {
  name: string;
  /** YYYY-MM-DD, must be under 18 on the Dominican calendar. */
  birthDate: string;
  /** Optional (minors often have none); when given: 11 digits, check digit, unique. */
  cedula?: string | null;
  photoBase64?: string | null;
  /** Optional seguro médico (principal first, max 2). */
  insurances?: InsurancePolicy[];
};

/** POST …/dependents/:id/migrate: cédula + email required; answers with a claim code (shown once). */
export type MigrateDependentInput = { cedula: string; email: string };
/** Dependent migration result. */
export type MigrateDependentResult = {
  code: string;
  expiresAt: string;
  patientName: string;
  cedula: string;
  email: string;
};

/** YYYY-MM-DD in the past (not before 1900), or null. */
export function parseBirthDate(raw: unknown, now: Date = new Date()): string | null | "invalid" {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return "invalid";
  const d = new Date(`${raw}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== raw) return "invalid";
  if (d.getTime() > now.getTime() || d.getUTCFullYear() < 1900) return "invalid";
  return raw;
}

/* ------------------------------------------------------------------ */
/* Doctor-to-doctor patient referrals ("Referir paciente")             */
/* ------------------------------------------------------------------ */

export const REFERRAL_NOTE_MAX = 4000;
/** Signature PNG size cap (bytes). */
export const REFERRAL_SIGNATURE_MAX_BYTES = 150_000;

/** New referral. */
export type CreateReferralInput = {
  toDoctorId: string;
  cedula: string;
  note: string;
  /** Click-to-sign: true once the doctor pressed "Firmar" (no drawing). */
  signed: boolean;
  /** When the doctor clicked "Firmar" (ISO). The server checks it is recent. */
  signedAt: string;
};

/** Doctor in a referral. */
export type ReferralDoctorRef = { id: string; name: string; specialty: string | null; profilePath: string };

/** Referral list item. */
export type ReferralSummary = {
  id: string;
  createdAt: string;
  from: ReferralDoctorRef;
  to: ReferralDoctorRef;
  patientId: string;
  patientName: string;
  /** Masked (***-****###-#). */
  patientCedulaMasked: string;
  /** Full cédula (###-#######-#) for both doctors of the referral. */
  patientCedula?: string;
  /** Receiving doctor opened it (null = unread). */
  readAt: string | null;
};

/** Referral detail with note and signature. */
export type ReferralDetail = ReferralSummary & {
  note: string;
  /** Old drawn signature (data:image/png;base64,…); null for click-to-sign referrals. */
  signatureDataUrl: string | null;
  signerName: string;
  signerExequatur: string;
  /** Click-to-sign snapshot (null on referrals signed before it existed). */
  signerSpecialty: string | null;
  signedAt: string | null;
};

/** Received referrals and unread count. */
export type ReferralInbox = { items: ReferralSummary[]; unread: number };
