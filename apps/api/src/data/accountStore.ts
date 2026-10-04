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
  ageFromBirthDate,
  formatCedula,
  maskCedula,
  type FacilityKind,
  type FacilitySelf,
  type FacilitySubscriptionStatus,
  type PatientLookupResult,
  type PatientSelf,
} from "@doctoresrd/shared";
import { seedDemoInMemory } from "../config/dataMode";
import { nextId } from "./fake";
import { DEMO_DOCTOR_PASSWORD, constantTimeEqual, hashPassword, hashResetToken } from "./authStore";
import { randomBytes } from "crypto";

export type PatientRecord = {
  id: string;
  email: string;
  /** 11 digits, normalized. */
  cedula: string;
  passwordHash: string;
  name: string;
  phone: string | null;
  /** YYYY-MM-DD */
  birthDate: string | null;
  photoUrl: string | null;
  bloodType: string | null;
  medicalConditions: string[];
  allergies: string[];
  bioUpdatedAt: string | null;
  bioUpdatedByName: string | null;
  active: boolean;
  createdAt: string;
};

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
  licenseNumber: string | null;
  verificationStatus: string;
  photoUrl: string | null;
  active: boolean;
  subscriptionStatus: FacilitySubscriptionStatus;
  subscriptionRenewsAt: string | null;
  subscriptionCancelAtPeriodEnd: boolean;
  paymentGraceUntil: string | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  createdAt: string;
};

export type AccountResetToken = {
  /** SHA-256 of the raw token (hashResetToken). */
  token: string;
  accountType: "patient" | "facility";
  accountId: string;
  expiresAt: number;
};

export const patients: PatientRecord[] = [];
export const facilities: FacilityRecord[] = [];
export const accountResetTokens: AccountResetToken[] = [];

/* ------------------------------------------------------------------ */
/* Demo data (fake mode only)                                          */
/* ------------------------------------------------------------------ */

export const DEMO_PATIENT_EMAIL = "paciente@example.com";
export const DEMO_PATIENT_CEDULA = "00112345678";
export const DEMO_PHARMACY_EMAIL = "farmacia@example.com";
export const DEMO_LAB_EMAIL = "laboratorio@example.com";
/** Pharmacy with no plan (Buscar Paciente blocked until it subscribes). */
export const DEMO_PHARMACY_NO_PLAN_EMAIL = "farmacia.sinplan@example.com";

let seeded = false;
export function ensureAccountsSeeded(): void {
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
      bioUpdatedAt: null,
      bioUpdatedByName: null,
      active: true,
      createdAt: created,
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
      bioUpdatedAt: null,
      bioUpdatedByName: null,
      active: true,
      createdAt: created,
    }
  );
  const base = {
    passwordHash: hash,
    rnc: null,
    city: "Santo Domingo",
    lat: null,
    lng: null,
    licenseNumber: null,
    verificationStatus: "none",
    photoUrl: null,
    active: true,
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
      licenseNumber: "FAR-0001",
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
      licenseNumber: "LAB-0001",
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
      subscriptionStatus: "none",
      subscriptionRenewsAt: null,
    }
  );
}
ensureAccountsSeeded();

/* ------------------------------------------------------------------ */
/* Lookups                                                             */
/* ------------------------------------------------------------------ */

export function findPatientByEmail(email: string): PatientRecord | undefined {
  const key = email.trim().toLowerCase();
  return patients.find((p) => p.email === key);
}

export function findPatientByCedula(cedulaDigits: string): PatientRecord | undefined {
  return patients.find((p) => p.cedula === cedulaDigits);
}

export function getPatient(id: string): PatientRecord | undefined {
  return patients.find((p) => p.id === id);
}

export function findFacilityByEmail(kind: FacilityKind, email: string): FacilityRecord | undefined {
  const key = email.trim().toLowerCase();
  return facilities.find((f) => f.kind === kind && f.email === key);
}

export function getFacility(id: string): FacilityRecord | undefined {
  return facilities.find((f) => f.id === id);
}

/* ------------------------------------------------------------------ */
/* Registration                                                        */
/* ------------------------------------------------------------------ */

function taken(code: "EMAIL_TAKEN" | "CEDULA_TAKEN"): Error {
  return Object.assign(new Error(code), { code });
}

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
    bioUpdatedAt: null,
    bioUpdatedByName: null,
    active: true,
    createdAt: new Date().toISOString(),
  };
  patients.push(rec);
  return rec;
}

export async function registerFacility(input: {
  kind: FacilityKind;
  email: string;
  password: string;
  name: string;
  address: string;
  city: string | null;
  phone: string;
  rnc: string | null;
  licenseNumber: string | null;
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
    licenseNumber: input.licenseNumber,
    // A license number goes to admin review (phase 2 gate for record access).
    verificationStatus: input.licenseNumber ? "pending" : "none",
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
    email: p.email,
    cedula: formatCedula(p.cedula),
    name: p.name,
    phone: p.phone,
    birthDate: p.birthDate,
    photoUrl: p.photoUrl,
    bloodType: p.bloodType,
    medicalConditions: [...p.medicalConditions],
    allergies: [...(p.allergies ?? [])],
    createdAt: p.createdAt,
  };
}

/** What a doctor / pharmacy / lab sees after a (logged) cédula lookup. No email/phone. */
export function toPatientLookup(p: PatientRecord, now: Date = new Date()): PatientLookupResult {
  return {
    id: p.id,
    name: p.name,
    cedula: formatCedula(p.cedula),
    photoUrl: p.photoUrl,
    birthDate: p.birthDate,
    age: ageFromBirthDate(p.birthDate, now),
    bloodType: p.bloodType,
    medicalConditions: [...p.medicalConditions],
    allergies: [...(p.allergies ?? [])],
    bioUpdatedAt: p.bioUpdatedAt ?? null,
    bioUpdatedByName: p.bioUpdatedByName ?? null,
  };
}

/** Doctor edit of the medical bio (blood type, conditions, allergies). */
export function updatePatientBio(
  p: PatientRecord,
  patch: { bloodType?: string | null; medicalConditions?: string[]; allergies?: string[] },
  byName: string,
  now: Date = new Date()
): PatientRecord {
  if (patch.bloodType !== undefined) p.bloodType = patch.bloodType;
  if (patch.medicalConditions !== undefined) p.medicalConditions = [...patch.medicalConditions];
  if (patch.allergies !== undefined) p.allergies = [...patch.allergies];
  p.bioUpdatedAt = now.toISOString();
  p.bioUpdatedByName = byName;
  return p;
}

export function patientCedulaMasked(p: PatientRecord): string {
  return maskCedula(p.cedula);
}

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
    licenseNumber: f.licenseNumber,
    verificationStatus: f.verificationStatus,
    photoUrl: f.photoUrl,
    subscriptionStatus: f.subscriptionStatus,
    subscriptionRenewsAt: f.subscriptionRenewsAt,
    subscriptionCancelAtPeriodEnd: f.subscriptionCancelAtPeriodEnd,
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
