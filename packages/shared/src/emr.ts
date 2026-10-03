/**
 * EMR (expediente médico) — shared types and rules.
 *
 * Phase 1: patient / pharmacy / laboratory accounts, cédula lookup, access log.
 * Phase 2+ (types below already fixed so the data model fits): typed, color-coded
 * record entries with a "signed by" line, date and attachments.
 */

/* ------------------------------------------------------------------ */
/* Roles                                                               */
/* ------------------------------------------------------------------ */

/** Every login type. `admin` stays hidden (entered through the doctor portal). */
export type AccountRole = "patient" | "doctor" | "pharmacy" | "laboratory" | "admin";

/** Pharmacies and laboratories share one account table (`facilities`). */
export type FacilityKind = "pharmacy" | "laboratory";
export const FACILITY_KINDS: readonly FacilityKind[] = ["pharmacy", "laboratory"] as const;

export function isFacilityKind(v: unknown): v is FacilityKind {
  return v === "pharmacy" || v === "laboratory";
}

/** Roles that may look a patient up by cédula (and, in phase 2, open the record). */
export const PATIENT_LOOKUP_ROLES: readonly AccountRole[] = ["doctor", "pharmacy", "laboratory"] as const;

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
 * Check digit (JCE, Luhn-style with weights 1,2,1,2…). Informational only: some
 * older valid cédulas fail it, so sign-up validates the format, not this.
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
/* Account DTOs                                                        */
/* ------------------------------------------------------------------ */

export const BLOOD_TYPES = ["O+", "O-", "A+", "A-", "B+", "B-", "AB+", "AB-"] as const;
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

export type FacilitySubscriptionStatus = "none" | "active" | "past_due" | "canceled";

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
  licenseNumber: string | null;
  /** none | pending | verified | rejected — license review by admin (phase 2 gate). */
  verificationStatus: string;
  photoUrl: string | null;
  subscriptionStatus: FacilitySubscriptionStatus;
  subscriptionRenewsAt: string | null;
  subscriptionCancelAtPeriodEnd: boolean;
  createdAt: string;
};

export type FacilityBillingStatus = {
  mode: "fake" | "stripe";
  kind: FacilityKind;
  subscriptionStatus: FacilitySubscriptionStatus;
  subscriptionRenewsAt: string | null;
  /** Monthly price for this location, in DOP. */
  planAmountDop: number;
  /** True when the account may use Buscar Paciente. */
  canLookupPatients: boolean;
};

export type AccountAuthResponse =
  | { token: string; role: "patient"; patient: PatientSelf }
  | { token: string; role: FacilityKind; facility: FacilitySelf };

/* ------------------------------------------------------------------ */
/* Billing (facilities)                                                */
/* ------------------------------------------------------------------ */

/** RD$2,000 per month PER LOCATION (each location = one account). */
export const PHARMACY_PLAN_MONTHLY_AMOUNT_DOP = 2000;
/** Lab pricing not decided yet: defaults to the pharmacy price (API env LAB_PLAN_MONTHLY_AMOUNT_DOP). */
export const LAB_PLAN_MONTHLY_AMOUNT_DOP_DEFAULT = PHARMACY_PLAN_MONTHLY_AMOUNT_DOP;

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
  | "prescription.fulfill";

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
  | "lab_result"
  | "medical_procedure"
  | "dental_procedure"
  | "prescription"
  | "vaccination"
  | "note";

/**
 * Color-coded, expandable entries (patient profile). Prescriptions are orange; a
 * dispensed prescription additionally shows "Despachada por X" (teal).
 */
export const RECORD_ENTRY_TYPES: Record<
  RecordEntryType,
  { labelEs: string; labelEn: string; color: string }
> = {
  lab_result: { labelEs: "Resultados de laboratorio", labelEn: "Laboratory results", color: "#9ca3af" },
  medical_procedure: { labelEs: "Procedimiento médico", labelEn: "Medical procedure", color: "#86efac" },
  dental_procedure: { labelEs: "Procedimiento dental", labelEn: "Dental procedure", color: "#f9a8d4" },
  prescription: { labelEs: "Receta médica", labelEn: "Prescription", color: "#fdba74" },
  vaccination: { labelEs: "Vacunación", labelEn: "Vaccination", color: "#fde047" },
  note: { labelEs: "Nota", labelEn: "Note", color: "#93c5fd" },
};
export const PRESCRIPTION_DISPENSED_COLOR = "#5eead4";

/**
 * Who may see / add which entry types (phase 2 enforces it in the API). Nobody
 * edits or deletes entries: corrections are new entries (append-only record).
 *
 * NOTE pharmacy visibility: the written spec says "records and prescriptions";
 * the logic diagram says pharmacists only see prescriptions. Least privilege
 * (prescriptions only) is the default here — pending Rafael's confirmation.
 */
export const RECORD_PERMISSIONS: Record<
  Exclude<AccountRole, "admin">,
  { view: readonly RecordEntryType[] | "all" | "own"; add: readonly RecordEntryType[]; fulfillPrescriptions: boolean; editMedicalBio: boolean }
> = {
  patient: { view: "own", add: [], fulfillPrescriptions: false, editMedicalBio: false },
  doctor: {
    view: "all",
    add: ["medical_procedure", "dental_procedure", "prescription", "vaccination", "note"],
    fulfillPrescriptions: false,
    editMedicalBio: true,
  },
  pharmacy: { view: ["prescription"], add: [], fulfillPrescriptions: true, editMedicalBio: false },
  laboratory: { view: "all", add: ["lab_result"], fulfillPrescriptions: false, editMedicalBio: false },
};

/** Phase 2 entry shape (API → SPA). */
export type RecordEntry = {
  id: string;
  patientId: string;
  type: RecordEntryType;
  title: string;
  body: string;
  occurredAt: string;
  authorType: AccountRole;
  authorId: string;
  /** "Firmado por Dr. X, exequátur 1234 — Clínica Y" */
  signedByName: string;
  signedByCredential: string | null;
  institution: string | null;
  attachments: Array<{ id: string; fileName: string; mimeType: string; byteSize: number }>;
  /** Prescriptions only. */
  fulfilledAt: string | null;
  fulfilledByName: string | null;
  createdAt: string;
};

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

/** YYYY-MM-DD in the past (not before 1900), or null. */
export function parseBirthDate(raw: unknown, now: Date = new Date()): string | null | "invalid" {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return "invalid";
  const d = new Date(`${raw}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== raw) return "invalid";
  if (d.getTime() > now.getTime() || d.getUTCFullYear() < 1900) return "invalid";
  return raw;
}
