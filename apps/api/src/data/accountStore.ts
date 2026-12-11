/**
 * EMR phase 1 — patient and facility (pharmacy / laboratory) accounts.
 *
 * Same pattern as the doctor stores: in-memory arrays that are the whole truth in
 * fake mode and a cache of Postgres (patients / facilities tables) in database
 * mode (data/persistence/tables.ts). Password hashes and cédulas stay here; the
 * DTO helpers below decide what each audience may see.
 */
import bcrypt from "bcryptjs";
import {
  RECOVERY_CODE_ALPHABET,
  RECOVERY_CODE_LENGTH,
  RECOVERY_CODE_TTL_DAYS,
  ageFromBirthDate,
  drAgeFromBirthDate,
  isMigratableAge,
  type DependentSummary,
  isFacilityLicenseExpired,
  formatCedula,
  formatRnc,
  normalizeRnc,
  rncKind,
  type AdminFacilityRow,
  maskCedula,
  type FacilityKind,
  type FacilitySelf,
  type FacilitySubscriptionStatus,
  type PatientLookupResult,
  type InsurancePolicy,
  type PatientSelf,
} from "@doctoresrd/shared";
import { seedDemoInMemory } from "../config/dataMode";
import { LEGAL_VERSION } from "@doctoresrd/shared";
import { getDoctor, nextId } from "./fake";
import { DEMO_DOCTOR_PASSWORD, constantTimeEqual, hashPassword, hashResetToken } from "./authStore";
import { randomBytes } from "crypto";
import { signMediaUrl } from "../services/mediaSigning";
import { setPatientSessionCheck, setSessionCheck } from "../middleware/auth";

/** Recovery-code state of an account (hashes only, plus which were used). */
export type RecoveryCodeState = {
  /** bcrypt hash of the normalized code (never the code itself). */
  hash: string;
  expiresAt: string;
  createdAt: string;
  /** Doctor id. */
  createdBy: string;
};

/** A patient account (or doctor-created / dependent profile) as kept in memory and persisted. */
export type PatientRecord = {
  id: string;
  /** Null while the profile is "no reclamado" (doctor-created; can't log in). */
  email: string | null;
  /** 11 digits, normalized. Null only for a dependent without cédula (yet). */
  cedula: string | null;
  /** Null while the profile is "no reclamado". */
  passwordHash: string | null;
  name: string;
  phone: string | null;
  /** YYYY-MM-DD */
  birthDate: string | null;
  photoUrl: string | null;
  bloodType: string | null;
  medicalConditions: string[];
  allergies: string[];
  continuousMedications: string[];
  /** Seguro médico: [principal, secundario?]. Absent = none. */
  insurances?: InsurancePolicy[];
  bioUpdatedAt: string | null;
  bioUpdatedByName: string | null;
  active: boolean;
  createdAt: string;
  /** Doctor who created the profile on the patient's behalf (absent = self sign-up). */
  createdByDoctorId?: string | null;
  /** Canonical claimed status: set at self-registration or completed code claim. */
  claimedAt?: string | null;
  /** Explicit adult handoff started; guardian access stays until the adult claims. */
  dependentHandoffAt?: string | null;
  /** Bumped on recovery; patient tokens carry it (`sv`) and older ones are rejected. */
  sessionVersion?: number;
  /** LEGAL_VERSION accepted (Términos + Privacidad) and when. */
  termsVersion?: string | null;
  termsAcceptedAt?: string | null;
  /** Current single-use claim / recovery code, if any. */
  recoveryCode?: RecoveryCodeState | null;
  /** Dependiente (menor de 18): no login, linked to a guardian until "Migrar a cuenta común". */
  isDependent?: boolean;
  /** Guardian patient account (absent when only the creating doctor is the guardian). */
  guardianPatientId?: string | null;
  /** Doctor who created the dependent. */
  guardianDoctorId?: string | null;
};

/** A pharmacy or laboratory account. */
export type FacilityRecord = {
  id: string;
  kind: FacilityKind;
  email: string;
  passwordHash: string;
  name: string;
  rnc: string | null;
  address: string;
  city: string | null;
  lat: number | null;
  lng: number | null;
  phone: string;
  registroMercantil: string | null;
  /** Habilitación MISPAS. */
  licenseNumber: string | null;
  verificationStatus: string;
  verificationNote: string | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
  /** Phase 4: admin verification valid until (end of the chosen day, DR). Null = legacy, no expiry. */
  licenseVerifiedUntil: string | null;
  photoUrl: string | null;
  active: boolean;
  subscriptionStatus: FacilitySubscriptionStatus;
  subscriptionRenewsAt: string | null;
  subscriptionCancelAtPeriodEnd: boolean;
  paymentGraceUntil: string | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  createdAt: string;
  /** Bumped by a password reset: older login tokens are rejected. */
  sessionVersion?: number;
  /** LEGAL_VERSION accepted (Términos + Privacidad) and when. */
  termsVersion?: string | null;
  termsAcceptedAt?: string | null;
};

/** One-time password reset token for a patient or facility (hash only). */
export type AccountResetToken = {
  /** SHA-256 of the raw token (hashResetToken). */
  token: string;
  accountType: "patient" | "facility";
  accountId: string;
  expiresAt: number;
};

/** All patient profiles (the persistence layer mirrors them to Postgres). */
export const patients: PatientRecord[] = [];
/** All pharmacy and laboratory accounts. */
export const facilities: FacilityRecord[] = [];
/** Pending password reset tokens. */
export const accountResetTokens: AccountResetToken[] = [];

/* ------------------------------------------------------------------ */
/* Demo data (fake mode only)                                          */
/* ------------------------------------------------------------------ */

export const DEMO_PATIENT_EMAIL = "paciente@example.com";
/** Cédula of the demo patient (demo/fake-data mode only). */
export const DEMO_PATIENT_CEDULA = "00112345678";
/** Email of the demo pharmacy. */
export const DEMO_PHARMACY_EMAIL = "farmacia@example.com";
/** Email of the demo laboratory. */
export const DEMO_LAB_EMAIL = "laboratorio@example.com";
/** Pharmacy with no plan (Buscar Paciente blocked until it subscribes). */
export const DEMO_PHARMACY_NO_PLAN_EMAIL = "farmacia.sinplan@example.com";

let seeded = false;
/** Seeds the demo patient/pharmacy/lab once (no-op outside fake-data mode). */
function ensureAccountsSeeded(): void {
  if (seeded) return;
  seeded = true;
  if (!seedDemoInMemory) return;
  const hash = bcrypt.hashSync(DEMO_DOCTOR_PASSWORD, 10);
  const created = "2026-09-21T12:00:00.000Z";
  const renews = "2099-01-01T00:00:00.000Z";
  patients.push(
    {
      id: "pat-1",
      email: DEMO_PATIENT_EMAIL,
      cedula: DEMO_PATIENT_CEDULA,
      passwordHash: hash,
      name: "Juan Pérez",
      phone: "809-555-0101",
      birthDate: "1990-05-10",
      photoUrl: null,
      bloodType: "O+",
      medicalConditions: ["Prediabetes"],
      allergies: ["Penicilina"],
      continuousMedications: ["Metformina 500 mg"],
      bioUpdatedAt: null,
      bioUpdatedByName: null,
      active: true,
      createdAt: created,
      claimedAt: created,
    },
    {
      id: "pat-2",
      email: "ana.paciente@example.com",
      cedula: "40212345671",
      passwordHash: hash,
      name: "Ana Martínez",
      phone: null,
      birthDate: null,
      photoUrl: null,
      bloodType: null,
      medicalConditions: [],
      allergies: [],
      continuousMedications: [],
      bioUpdatedAt: null,
      bioUpdatedByName: null,
      active: true,
      createdAt: created,
      claimedAt: created,
    }
  );
  const base = {
    passwordHash: hash,
    city: "Santo Domingo",
    lat: null,
    lng: null,
    licenseNumber: null,
    registroMercantil: null,
    verificationNote: null,
    photoUrl: null,
    active: true,
    licenseVerifiedUntil: null as string | null,
    subscriptionCancelAtPeriodEnd: false,
    paymentGraceUntil: null,
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    createdAt: created,
  } as const;
  facilities.push(
    {
      ...base,
      id: "fac-1",
      kind: "pharmacy",
      email: DEMO_PHARMACY_EMAIL,
      name: "Farmacia Central — Naco",
      address: "Av. Tiradentes 10, Naco",
      phone: "809-555-0200",
      rnc: "101000011",
      licenseNumber: "FAR-0001",
      verificationStatus: "verified",
      verifiedAt: created,
      verifiedBy: "demo-admin",
      licenseVerifiedUntil: "2027-09-22T03:59:59.999Z",
      subscriptionStatus: "active",
      subscriptionRenewsAt: renews,
    },
    {
      ...base,
      id: "fac-2",
      kind: "laboratory",
      email: DEMO_LAB_EMAIL,
      name: "Laboratorio Clínico Duarte",
      address: "Av. Duarte 55",
      phone: "809-555-0300",
      rnc: "101000022",
      registroMercantil: "12345SD",
      licenseNumber: "LAB-0001",
      verificationStatus: "verified",
      verifiedAt: created,
      verifiedBy: "demo-admin",
      licenseVerifiedUntil: "2027-09-22T03:59:59.999Z",
      subscriptionStatus: "active",
      subscriptionRenewsAt: renews,
    },
    {
      ...base,
      id: "fac-3",
      kind: "pharmacy",
      email: DEMO_PHARMACY_NO_PLAN_EMAIL,
      name: "Farmacia Sin Plan",
      address: "Calle El Conde 1",
      phone: "809-555-0400",
      rnc: "101000033",
      licenseNumber: "FAR-0003",
      verificationStatus: "pending",
      verifiedAt: null,
      verifiedBy: null,
      subscriptionStatus: "none",
      subscriptionRenewsAt: null,
    }
  );
  // Demo / e2e accounts have accepted the current Términos (no re-accept modal in dev).
  const at = new Date().toISOString();
  for (const a of [...patients, ...facilities]) {
    if (a.passwordHash && !a.termsVersion) Object.assign(a, { termsVersion: LEGAL_VERSION, termsAcceptedAt: at });
  }
}
ensureAccountsSeeded();

/* ------------------------------------------------------------------ */
/* Lookups                                                             */
/* ------------------------------------------------------------------ */

export function findPatientByEmail(email: string): PatientRecord | undefined {
  const key = email.trim().toLowerCase();
  if (!key) return undefined;
  return patients.find((p) => p.email !== null && p.email === key);
}

/** "No reclamado": created by a doctor, no login yet. */
export function isPatientClaimed(p: Pick<PatientRecord, "claimedAt">): boolean {
  return Boolean(p.claimedAt);
}

/** Finds an active patient by cédula (11 digits, no dashes). */
export function findPatientByCedula(cedulaDigits: string): PatientRecord | undefined {
  return patients.find((p) => p.cedula === cedulaDigits);
}

/** Finds a patient by id. */
export function getPatient(id: string): PatientRecord | undefined {
  return patients.find((p) => p.id === id);
}

/** Active dependents of a guardian patient account. */
export function dependentsOf(guardianPatientId: string): PatientRecord[] {
  return patients.filter((p) => p.isDependent === true && p.guardianPatientId === guardianPatientId && p.active);
}

/** Is `viewerPatientId` the guardian patient of `p`? (Only while p is still a dependent.) */
export function isGuardianPatientOf(viewerPatientId: string, p: PatientRecord | undefined): boolean {
  return Boolean(p && p.isDependent === true && p.guardianPatientId === viewerPatientId);
}

/**
 * A doctor-created or guardian-created dependent (menor de 18). No email, no password:
 * it can't log in. Caller validated the input (age, cédula) and wrote the access-log row.
 */
/**
 * A dependent's tutor must be an active, ADULT (18+ when the birth date is known), non-dependent
 * patient. Returns an error code, or null when the guardian is valid.
 */
export function guardianError(guardianPatientId: string | null | undefined, now: Date = new Date()): "TUTOR_REQUIRED" | "GUARDIAN_NOT_FOUND" | "GUARDIAN_IS_DEPENDENT" | "GUARDIAN_NOT_ADULT" | null {
  if (!guardianPatientId) return "TUTOR_REQUIRED";
  const g = getPatient(guardianPatientId);
  if (!g || !g.active) return "GUARDIAN_NOT_FOUND";
  if (g.isDependent) return "GUARDIAN_IS_DEPENDENT";
  const age = ageFromBirthDate(g.birthDate, now);
  if (age !== null && age < 18) return "GUARDIAN_NOT_ADULT";
  return null;
}

/** Creates a dependent (under 18) linked to a guardian patient or the creating doctor. */
export function createDependent(input: {
  id?: string;
  name: string;
  birthDate: string;
  cedula: string | null;
  photoUrl?: string | null;
  guardianPatientId: string | null;
  guardianDoctorId: string | null;
  now?: Date;
  /** Tests only: recreate a LEGACY tutor-less dependent (no route can create one any more). */
  legacyNoGuardian?: boolean;
}): PatientRecord {
  const gErr = input.legacyNoGuardian ? null : guardianError(input.guardianPatientId);
  if (gErr) throw Object.assign(new Error(gErr), { code: gErr });
  if (input.cedula && findPatientByCedula(input.cedula)) throw taken("CEDULA_TAKEN");
  const rec: PatientRecord = {
    id: input.id ?? newPatientId(),
    email: null,
    cedula: input.cedula,
    passwordHash: null,
    name: input.name.trim(),
    phone: null,
    birthDate: input.birthDate,
    photoUrl: input.photoUrl ?? null,
    bloodType: null,
    medicalConditions: [],
    allergies: [],
    continuousMedications: [],
    bioUpdatedAt: null,
    bioUpdatedByName: null,
    active: true,
    createdAt: (input.now ?? new Date()).toISOString(),
    createdByDoctorId: input.guardianDoctorId,
    claimedAt: null,
    sessionVersion: 0,
    recoveryCode: null,
    isDependent: true,
    guardianPatientId: input.guardianPatientId,
    guardianDoctorId: input.guardianDoctorId,
  };
  patients.push(rec);
  return rec;
}

/** Start an explicit adult handoff. Guardian access ends only when the adult completes the claim. */
export function applyDependentMigration(p: PatientRecord, cedula: string, email: string): void {
  p.cedula = cedula;
  p.email = email.trim().toLowerCase();
  p.dependentHandoffAt = new Date().toISOString();
}

/** Finds a pharmacy or laboratory by login email. */
export function findFacilityByEmail(kind: FacilityKind, email: string): FacilityRecord | undefined {
  const key = email.trim().toLowerCase();
  return facilities.find((f) => f.kind === kind && f.email === key);
}

/** Finds a facility by id. */
export function getFacility(id: string): FacilityRecord | undefined {
  return facilities.find((f) => f.id === id);
}

/* ------------------------------------------------------------------ */
/* Registration                                                        */
/* ------------------------------------------------------------------ */

function taken(code: "EMAIL_TAKEN" | "CEDULA_TAKEN"): Error {
  return Object.assign(new Error(code), { code });
}

/** Registers a patient (or claims a doctor-created profile with its single-use claim code). */
export async function registerPatient(input: {
  email: string;
  cedula: string;
  password: string;
  name: string;
  phone: string | null;
  birthDate: string | null;
}): Promise<PatientRecord> {
  const email = input.email.trim().toLowerCase();
  if (findPatientByEmail(email)) throw taken("EMAIL_TAKEN");
  if (findPatientByCedula(input.cedula)) throw taken("CEDULA_TAKEN");
  const passwordHash = await hashPassword(input.password);
  // Re-check after the async hash (two sign-ups racing for the same cédula).
  if (findPatientByEmail(email)) throw taken("EMAIL_TAKEN");
  if (findPatientByCedula(input.cedula)) throw taken("CEDULA_TAKEN");
  const rec: PatientRecord = {
    id: nextId("pat"),
    email,
    cedula: input.cedula,
    passwordHash,
    name: input.name.trim(),
    phone: input.phone,
    birthDate: input.birthDate,
    photoUrl: null,
    bloodType: null,
    medicalConditions: [],
    allergies: [],
    continuousMedications: [],
    bioUpdatedAt: null,
    bioUpdatedByName: null,
    active: true,
    createdAt: new Date().toISOString(),
    claimedAt: new Date().toISOString(),
  };
  patients.push(rec);
  return rec;
}

/**
 * Doctor creates a "no reclamado" profile (no email / password: can't log in
 * until the patient claims it with a code). Caller validated the input and
 * wrote the access-log row. Throws CEDULA_TAKEN when the cédula exists.
 */
export function createUnclaimedPatient(input: {
  id?: string;
  cedula: string;
  name: string;
  birthDate: string;
  phone: string | null;
  photoUrl?: string | null;
  doctorId: string;
  now?: Date;
}): PatientRecord {
  if (findPatientByCedula(input.cedula)) throw taken("CEDULA_TAKEN");
  const rec: PatientRecord = {
    id: input.id ?? newPatientId(),
    email: null,
    cedula: input.cedula,
    passwordHash: null,
    name: input.name.trim(),
    phone: input.phone,
    birthDate: input.birthDate,
    photoUrl: input.photoUrl ?? null,
    bloodType: null,
    medicalConditions: [],
    allergies: [],
    continuousMedications: [],
    bioUpdatedAt: null,
    bioUpdatedByName: null,
    active: true,
    createdAt: (input.now ?? new Date()).toISOString(),
    createdByDoctorId: input.doctorId,
    claimedAt: null,
    sessionVersion: 0,
    recoveryCode: null,
  };
  patients.push(rec);
  return rec;
}

/** Reserve an id before the audit row is written (the row names the new patient). */
export function newPatientId(): string {
  return nextId("pat");
}

/* ------------------------------------------------------------------ */
/* Claim / recovery codes                                              */
/* ------------------------------------------------------------------ */

const RECOVERY_CODE_BCRYPT_ROUNDS = 10;

/** 10 chars from a 30-symbol alphabet (~49 bits), uniform (rejection sampling). */
export function generateRecoveryCode(): string {
  let out = "";
  while (out.length < RECOVERY_CODE_LENGTH) {
    for (const b of randomBytes(16)) {
      if (b >= 240) continue; // 240 = 8 × 30: keeps the distribution uniform
      out += RECOVERY_CODE_ALPHABET[b % RECOVERY_CODE_ALPHABET.length];
      if (out.length === RECOVERY_CODE_LENGTH) break;
    }
  }
  return out;
}

/** bcrypt hash of a normalized recovery code. */
export async function hashRecoveryCode(code: string): Promise<string> {
  return bcrypt.hash(code, RECOVERY_CODE_BCRYPT_ROUNDS);
}

/** Replace any previous code (the old one stops working at once). */
export function setRecoveryCode(p: PatientRecord, hash: string, doctorId: string, now: Date = new Date()): RecoveryCodeState {
  const state: RecoveryCodeState = {
    hash,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + RECOVERY_CODE_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString(),
    createdBy: doctorId,
  };
  p.recoveryCode = state;
  return state;
}

const DUMMY_CODE_HASH = bcrypt.hashSync("NOCODE0000", RECOVERY_CODE_BCRYPT_ROUNDS);

/**
 * Does `code` match the patient's current, unexpired code? Always spends one
 * bcrypt compare (also when there's no patient / no code) so timing reveals nothing.
 * Returns the state that matched (so the caller can check it wasn't replaced
 * while awaiting), or null.
 */
export async function checkRecoveryCode(
  p: PatientRecord | undefined,
  code: string,
  now: Date = new Date()
): Promise<RecoveryCodeState | null> {
  const state = p && p.active ? p.recoveryCode ?? null : null;
  const live = state && Date.parse(state.expiresAt) > now.getTime() ? state : null;
  const ok = await bcrypt.compare(code, live?.hash ?? DUMMY_CODE_HASH);
  return ok && live ? live : null;
}

/**
 * Code accepted: attach the new email + password to the existing profile (all
 * records stay). Claim (first time) or recovery (claimed): either way the code is
 * spent, pending reset links die and older sessions are revoked.
 */
export function applyPatientClaim(p: PatientRecord, email: string, passwordHash: string, now: Date = new Date()): "claim" | "recovery" {
  const purpose = isPatientClaimed(p) ? "recovery" : "claim";
  p.email = email.trim().toLowerCase();
  p.passwordHash = passwordHash;
  if (purpose === "claim") p.claimedAt = now.toISOString();
  p.sessionVersion = patientSessionVersion(p) + 1;
  p.recoveryCode = null;
  if (p.isDependent && p.dependentHandoffAt) {
    p.isDependent = false;
    p.guardianPatientId = null;
    p.guardianDoctorId = null;
    p.dependentHandoffAt = null;
  }
  for (let i = accountResetTokens.length - 1; i >= 0; i--) {
    const t = accountResetTokens[i];
    if (t.accountType === "patient" && t.accountId === p.id) accountResetTokens.splice(i, 1);
  }
  return purpose;
}

// Older patient tokens (before a recovery) stop working everywhere at once.
setPatientSessionCheck((sub, sv) => {
  const p = patients.find((x) => x.id === sub);
  if (!p) return true; // unknown ids are handled by each route (401 / 404)
  return isPatientClaimed(p) && Boolean(p.email && p.passwordHash) && !p.isDependent && sv >= patientSessionVersion(p);
});

for (const kind of ["pharmacy", "laboratory"] as const) {
  setSessionCheck(kind, (sub, sv) => {
    const f = facilities.find((x) => x.id === sub);
    if (!f) return true;
    return sv >= facilitySessionVersion(f);
  });
}

/** Session version of a facility (bumping it logs out every session). */
export function facilitySessionVersion(f: Pick<FacilityRecord, "sessionVersion">): number {
  return f.sessionVersion ?? 0;
}

/** Patient tokens carry this; recovery bumps it so older tokens stop working. */
export function patientSessionVersion(p: PatientRecord): number {
  return p.sessionVersion ?? 0;
}

/** Registers a pharmacy or laboratory (pending verification by DoctoresRD). */
export async function registerFacility(input: {
  kind: FacilityKind;
  email: string;
  password: string;
  name: string;
  address: string;
  city: string | null;
  phone: string;
  /** Required (digits, 9 or 11). */
  rnc: string;
  registroMercantil: string | null;
  licenseNumber: string;
}): Promise<FacilityRecord> {
  const email = input.email.trim().toLowerCase();
  if (findFacilityByEmail(input.kind, email)) throw taken("EMAIL_TAKEN");
  const passwordHash = await hashPassword(input.password);
  if (findFacilityByEmail(input.kind, email)) throw taken("EMAIL_TAKEN");
  const rec: FacilityRecord = {
    id: nextId("fac"),
    kind: input.kind,
    email,
    passwordHash,
    name: input.name.trim(),
    rnc: input.rnc,
    address: input.address.trim(),
    city: input.city,
    lat: null,
    lng: null,
    phone: input.phone,
    registroMercantil: input.registroMercantil,
    licenseNumber: input.licenseNumber,
    // Every new facility waits for an admin to check its RNC on DGII.
    verificationStatus: "pending",
    verificationNote: null,
    verifiedAt: null,
    verifiedBy: null,
    licenseVerifiedUntil: null,
    photoUrl: null,
    active: true,
    subscriptionStatus: "none",
    subscriptionRenewsAt: null,
    subscriptionCancelAtPeriodEnd: false,
    paymentGraceUntil: null,
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    createdAt: new Date().toISOString(),
  };
  facilities.push(rec);
  return rec;
}

/* ------------------------------------------------------------------ */
/* Password reset (admin-issued link, 1 h, single use — like doctors)   */
/* ------------------------------------------------------------------ */

export function createAccountPasswordReset(
  accountType: "patient" | "facility",
  accountId: string
): { resetUrl: string; token: string; expiresAt: string } {
  const exists = accountType === "patient" ? getPatient(accountId) : getFacility(accountId);
  if (!exists) throw Object.assign(new Error("Account not found"), { code: "ACCOUNT_NOT_FOUND" });
  const token = randomBytes(24).toString("hex");
  const expiresAt = Date.now() + 60 * 60 * 1000;
  for (let i = accountResetTokens.length - 1; i >= 0; i--) {
    const t = accountResetTokens[i];
    if (t.accountType === accountType && t.accountId === accountId) accountResetTokens.splice(i, 1);
  }
  accountResetTokens.push({ token: hashResetToken(token), accountType, accountId, expiresAt });
  const frontend = process.env.FRONTEND_URL?.split(",")[0]?.trim() || "http://localhost:5173";
  const type = accountType === "patient" ? "paciente" : (exists as FacilityRecord).kind === "laboratory" ? "laboratorio" : "farmacia";
  const resetUrl = `${frontend.replace(/\/$/, "")}/login?tipo=${type}&resetToken=${token}`;
  return { resetUrl, token, expiresAt: new Date(expiresAt).toISOString() };
}

/** Consumes a reset token and sets the new password (single use, expiring). */
export async function consumeAccountPasswordReset(
  accountType: "patient" | "facility",
  rawToken: string,
  newPassword: string
): Promise<string> {
  const now = Date.now();
  for (let i = accountResetTokens.length - 1; i >= 0; i--) {
    if (accountResetTokens[i].expiresAt <= now) accountResetTokens.splice(i, 1);
  }
  const hashed = hashResetToken(String(rawToken ?? ""));
  const entry = accountResetTokens.find((t) => t.accountType === accountType && constantTimeEqual(t.token, hashed));
  const acct = entry ? (accountType === "patient" ? getPatient(entry.accountId) : getFacility(entry.accountId)) : undefined;
  if (!entry || !acct) {
    throw Object.assign(new Error("Invalid or expired reset token"), { code: "INVALID_RESET_TOKEN" });
  }
  acct.passwordHash = await hashPassword(newPassword);
  // Every older session of this account stops working.
  acct.sessionVersion = (acct.sessionVersion ?? 0) + 1;
  for (let i = accountResetTokens.length - 1; i >= 0; i--) {
    const t = accountResetTokens[i];
    if (t.accountType === accountType && t.accountId === entry.accountId) accountResetTokens.splice(i, 1);
  }
  return entry.accountId;
}

/* ------------------------------------------------------------------ */
/* DTOs                                                                */
/* ------------------------------------------------------------------ */

/** The patient's own view. */
export function toPatientSelf(p: PatientRecord): PatientSelf {
  return {
    id: p.id,
    role: "patient",
    email: p.email ?? "",
    cedula: formatCedula(p.cedula ?? ""),
    name: p.name,
    phone: p.phone,
    birthDate: p.birthDate,
    photoUrl: signMediaUrl(p.photoUrl),
    bloodType: p.bloodType,
    medicalConditions: [...p.medicalConditions],
    allergies: [...(p.allergies ?? [])],
    continuousMedications: [...(p.continuousMedications ?? [])],
    insurances: (p.insurances ?? []).map((x) => ({ ...x })),
    createdAt: p.createdAt,
  };
}

/** What a doctor / pharmacy / lab sees after a (logged) cédula lookup. No email/phone. */
export function toDependentSummary(p: PatientRecord, now: Date = new Date()): DependentSummary {
  return {
    id: p.id,
    name: p.name,
    photoUrl: signMediaUrl(p.photoUrl),
    birthDate: p.birthDate,
    age: drAgeFromBirthDate(p.birthDate, now),
    cedula: formatCedula(p.cedula ?? ""),
    canMigrate: isMigratableAge(p.birthDate, now),
  };
}

type LookupViewer = { role: string; id: string };

/** What a provider sees after a cédula lookup (fields depend on the viewer's role). */
export function toPatientLookup(p: PatientRecord, now: Date = new Date(), viewer?: LookupViewer): PatientLookupResult {
  const out: PatientLookupResult = toPatientLookupBase(p, now);
  if (p.isDependent) {
    const guardian = p.guardianPatientId ? getPatient(p.guardianPatientId) : undefined;
    const guardianDoc = p.guardianDoctorId ? getDoctor(p.guardianDoctorId) : undefined;
    const mayMigrate = Boolean(
      viewer &&
        ((viewer.role === "patient" && p.guardianPatientId === viewer.id) ||
          (viewer.role === "doctor" && p.guardianDoctorId === viewer.id))
    );
    out.dependent = {
      guardianKind: guardian ? "patient" : "doctor",
      guardianName: guardian?.name ?? guardianDoc?.name ?? null,
      guardianPatientId: guardian?.id ?? null,
      canMigrate: mayMigrate && isMigratableAge(p.birthDate, now),
    };
  } else if (viewer?.role === "doctor") {
    out.dependents = dependentsOf(p.id).map((d) => toDependentSummary(d, now));
  }
  return out;
}

/** Common lookup fields: identity, age, tags, dependents. */
function toPatientLookupBase(p: PatientRecord, now: Date): PatientLookupResult {
  return {
    id: p.id,
    name: p.name,
    cedula: formatCedula(p.cedula ?? ""),
    photoUrl: signMediaUrl(p.photoUrl),
    birthDate: p.birthDate,
    age: drAgeFromBirthDate(p.birthDate, now),
    bloodType: p.bloodType,
    medicalConditions: [...p.medicalConditions],
    allergies: [...(p.allergies ?? [])],
    continuousMedications: [...(p.continuousMedications ?? [])],
    insurances: (p.insurances ?? []).map((x) => ({ ...x })),
    bioUpdatedAt: p.bioUpdatedAt ?? null,
    bioUpdatedByName: p.bioUpdatedByName ?? null,
    claimed: isPatientClaimed(p),
  };
}

/** Doctor edit of the medical bio (blood type, conditions, allergies). */
export function updatePatientBio(
  p: PatientRecord,
  patch: { bloodType?: string | null; medicalConditions?: string[]; allergies?: string[]; continuousMedications?: string[] },
  byName: string,
  now: Date = new Date()
): PatientRecord {
  if (patch.bloodType !== undefined) p.bloodType = patch.bloodType;
  if (patch.medicalConditions !== undefined) p.medicalConditions = [...patch.medicalConditions];
  if (patch.allergies !== undefined) p.allergies = [...patch.allergies];
  if (patch.continuousMedications !== undefined) p.continuousMedications = [...patch.continuousMedications];
  p.bioUpdatedAt = now.toISOString();
  p.bioUpdatedByName = byName;
  return p;
}

/**
 * Add / remove one header tag (doctor). Returns false when there was nothing to
 * do (already there / not there), so the caller can answer 409 / 404.
 */
export function applyPatientTagChange(
  p: PatientRecord,
  field: "allergies" | "continuousMedications" | "medicalConditions",
  tag: string,
  action: "add" | "remove",
  byName: string,
  now: Date = new Date()
): boolean {
  const list = [...(p[field] ?? [])];
  const key = tag.trim().toLocaleLowerCase("es");
  const idx = list.findIndex((x) => x.trim().toLocaleLowerCase("es") === key);
  if (action === "add") {
    if (idx >= 0) return false;
    list.push(tag);
  } else {
    if (idx < 0) return false;
    list.splice(idx, 1);
  }
  p[field] = list;
  p.bioUpdatedAt = now.toISOString();
  p.bioUpdatedByName = byName;
  return true;
}

/** Cédula masked for display ("***-*****67-8"). */
export function patientCedulaMasked(p: PatientRecord): string {
  return p.cedula ? maskCedula(p.cedula) : "Sin cédula";
}

/** A facility's own account view. */
export function toFacilitySelf(f: FacilityRecord): FacilitySelf {
  return {
    id: f.id,
    role: f.kind,
    kind: f.kind,
    email: f.email,
    name: f.name,
    rnc: f.rnc,
    address: f.address,
    city: f.city,
    phone: f.phone,
    registroMercantil: f.registroMercantil ?? null,
    licenseNumber: f.licenseNumber,
    verificationStatus: f.verificationStatus,
    verificationNote: f.verificationNote ?? null,
    verifiedAt: f.verifiedAt ?? null,
    licenseVerifiedUntil: f.licenseVerifiedUntil ?? null,
    licenseExpired: isFacilityLicenseExpired(f),
    photoUrl: f.photoUrl,
    subscriptionStatus: f.subscriptionStatus,
    subscriptionRenewsAt: f.subscriptionRenewsAt,
    subscriptionCancelAtPeriodEnd: f.subscriptionCancelAtPeriodEnd,
    createdAt: f.createdAt,
  };
}


/**
 * Admin decision (logged by the caller). Reject = also revoke a verified facility.
 * Approve (or renew) needs the expiry instant (`licenseVerifiedUntil`).
 */
export function setFacilityVerification(
  f: FacilityRecord,
  action: "approve" | "reject",
  admin: string,
  note: string | null,
  now: Date = new Date(),
  licenseVerifiedUntil: string | null = null
): FacilityRecord {
  if (action === "approve" && !canApproveFacility(f)) throw Object.assign(new Error("MISSING_DOCUMENTS"), { code: "MISSING_DOCUMENTS" });
  f.verificationStatus = action === "approve" ? "verified" : "rejected";
  f.verificationNote = action === "approve" ? null : note;
  f.verifiedAt = now.toISOString();
  f.verifiedBy = admin;
  f.licenseVerifiedUntil = action === "approve" ? licenseVerifiedUntil : null;
  return f;
}

/** All facilities (admin and persistence). */
export function listFacilities(): FacilityRecord[] {
  return facilities;
}

/** Both required identifiers on file (legacy rows may lack the habilitación). */
export function canApproveFacility(f: FacilityRecord): boolean {
  return Boolean(normalizeRnc(f.rnc) && f.licenseNumber?.trim());
}

/** Facility edited its RNC / Registro Mercantil / habilitación: back to admin review. */
export function markFacilityForReview(f: FacilityRecord): void {
  f.verificationStatus = "pending";
  f.verificationNote = null;
  f.verifiedAt = null;
  f.verifiedBy = null;
  f.licenseVerifiedUntil = null;
}

/** Facility row in the admin panel. */
export function toAdminFacilityRow(f: FacilityRecord): AdminFacilityRow {
  return {
    id: f.id,
    kind: f.kind,
    name: f.name,
    email: f.email,
    address: f.address,
    city: f.city,
    phone: f.phone,
    rnc: f.rnc,
    rncFormatted: f.rnc ? formatRnc(f.rnc) : null,
    rncKind: rncKind(f.rnc),
    registroMercantil: f.registroMercantil ?? null,
    licenseNumber: f.licenseNumber,
    verificationStatus: f.verificationStatus,
    verificationNote: f.verificationNote ?? null,
    verifiedAt: f.verifiedAt ?? null,
    verifiedBy: f.verifiedBy ?? null,
    licenseVerifiedUntil: f.licenseVerifiedUntil ?? null,
    licenseExpired: isFacilityLicenseExpired(f),
    subscriptionStatus: f.subscriptionStatus,
    canApprove: canApproveFacility(f),
    createdAt: f.createdAt,
  };
}

/** Tests: drop every account and reseed the demo ones. */
export function resetAccountsForTests(): void {
  patients.splice(0);
  facilities.splice(0);
  accountResetTokens.splice(0);
  seeded = false;
  ensureAccountsSeeded();
}
