/** Claim reservations are write-through, not cache+flush: one code has one owner at a time. */
import { randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { isMigratableAge, LEGAL_VERSION, RECOVERY_CODE_TTL_DAYS } from "@doctoresrd/shared";
import { useFakeData } from "../config/dataMode";
import { applyDependentMigration, applyPatientClaim, getPatient, type PatientRecord, type RecoveryCodeState } from "../data/accountStore";
import { constantTimeEqual, hashResetToken } from "../data/authStore";

/** How long a claim code stays reserved during signup. */
export const CLAIM_RESERVATION_MS = 15 * 60_000;
/** Claim code invalid or already in use. */
export class ClaimReservationError extends Error {
  constructor(public code: "CLAIM_RESERVED" | "INVALID_CLAIM_CODE" | "EMAIL_TAKEN") { super(code); }
}
type Reservation = { hash: string; codeHash: string; until: number };
const reservations = new Map<string, Reservation>();
let testDb: PrismaClient | null | undefined;
/** Test hook: sets the database. */
export function setPatientClaimDbForTests(db: PrismaClient | null | undefined): void { testDb = db; reservations.clear(); }
/** Database, if configured. */
function database(): PrismaClient | null {
  if (testDb !== undefined) return testDb;
  return useFakeData ? null : (require("../db/prisma") as typeof import("../db/prisma")).prisma;
}
/** Invalid claim error. */
const invalid = () => new ClaimReservationError("INVALID_CLAIM_CODE");
/** Active profile, and dependents only once migrated at 18. */
const canClaim = (p: PatientRecord) => p.active && (!p.isDependent || Boolean(p.dependentHandoffAt && isMigratableAge(p.birthDate)));

/** Reserves a doctor-created profile while the patient finishes signup. */
export async function reservePatientClaim(p: PatientRecord, state: RecoveryCodeState, existing?: string, now = new Date()): Promise<{ token: string; expiresAt: string }> {
  if (!canClaim(p) || p.recoveryCode?.hash !== state.hash || Date.parse(state.expiresAt) <= +now) throw invalid();
  const token = existing || randomBytes(32).toString("hex"), hash = hashResetToken(token);
  if (!/^[a-f0-9]{64}$/.test(token)) throw invalid();
  const until = new Date(Math.min(+now + CLAIM_RESERVATION_MS, Date.parse(state.expiresAt)));
  const db = database();
  if (db) {
    const changed = await db.patient.updateMany({ where: { id: p.id, active: true, recoveryCodeHash: state.hash, recoveryCodeExpiresAt: { gt: now },
      OR: [{ claimReservationHash: null }, { claimReservationCodeHash: { not: state.hash } }, { claimReservationUntil: { lte: now } }, ...(existing ? [{ claimReservationHash: hash }] : [])] },
      data: { claimReservationHash: hash, claimReservationCodeHash: state.hash, claimReservationUntil: until } });
    if (changed.count !== 1) throw new ClaimReservationError("CLAIM_RESERVED");
  } else {
    const current = reservations.get(p.id);
    if (current && current.codeHash === state.hash && current.until > +now && !constantTimeEqual(current.hash, hash)) throw new ClaimReservationError("CLAIM_RESERVED");
    reservations.set(p.id, { hash, codeHash: state.hash, until: +until });
  }
  return { token, expiresAt: until.toISOString() };
}

/** Releases a reservation. */
export async function releasePatientClaim(id: string, token: string): Promise<void> {
  const hash = hashResetToken(token), db = database();
  if (db) await db.patient.updateMany({ where: { id, claimReservationHash: hash }, data: { claimReservationHash: null, claimReservationCodeHash: null, claimReservationUntil: null } });
  else {
    const current = reservations.get(id);
    if (current && constantTimeEqual(current.hash, hash)) reservations.delete(id);
  }
}

/** Audit must have succeeded before this call. Code consumption, login and guardian handoff commit together. */
export async function completePatientClaim(p: PatientRecord, state: RecoveryCodeState, token: string, email: string, passwordHash: string, now = new Date()): Promise<{ patient: PatientRecord; purpose: "claim" | "recovery" }> {
  const hash = hashResetToken(token), db = database();
  if (db) {
    try {
      const row = await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM patients WHERE id = ${p.id} FOR UPDATE`;
        const current = await tx.patient.findUnique({ where: { id: p.id } });
        if (!current || !current.active || current.recoveryCodeHash !== state.hash || !current.recoveryCodeExpiresAt || current.recoveryCodeExpiresAt <= now ||
          current.claimReservationHash !== hash || current.claimReservationCodeHash !== state.hash || !current.claimReservationUntil || current.claimReservationUntil <= now ||
          (current.isDependent && (!current.dependentHandoffAt || !isMigratableAge(current.birthDate?.toISOString().slice(0, 10))))) throw invalid();
        const updated = await tx.patient.update({ where: { id: p.id }, data: {
          email, passwordHash, claimedAt: current.claimedAt ?? now, sessionVersion: { increment: 1 }, termsVersion: LEGAL_VERSION, termsAcceptedAt: now,
          recoveryCodeHash: null, recoveryCodeExpiresAt: null, recoveryCodeCreatedAt: null, recoveryCodeCreatedBy: null,
          claimReservationHash: null, claimReservationCodeHash: null, claimReservationUntil: null, dependentHandoffAt: null,
          ...(current.isDependent ? { isDependent: false, guardianPatientId: null, guardianDoctorId: null } : {}),
        } });
        await tx.passwordResetToken.deleteMany({ where: { accountType: "patient", accountId: p.id } });
        return { updated, purpose: current.claimedAt ? "recovery" as const : "claim" as const };
      });
      const target = getPatient(p.id) ?? p;
      applyPatientClaim(target, email, passwordHash, now); // Also discard cached password-reset links.
      Object.assign(target, { email: row.updated.email, passwordHash: row.updated.passwordHash, claimedAt: row.updated.claimedAt!.toISOString(), sessionVersion: row.updated.sessionVersion,
        termsVersion: row.updated.termsVersion, termsAcceptedAt: row.updated.termsAcceptedAt!.toISOString(), recoveryCode: null, dependentHandoffAt: null,
        isDependent: row.updated.isDependent, guardianPatientId: row.updated.guardianPatientId, guardianDoctorId: row.updated.guardianDoctorId });
      return { patient: target, purpose: row.purpose };
    } catch (err) {
      if ((err as { code?: string }).code === "P2002") throw new ClaimReservationError("EMAIL_TAKEN");
      throw err;
    }
  }
  const current = getPatient(p.id) ?? p, reserved = reservations.get(p.id);
  if (!canClaim(current) || current.recoveryCode?.hash !== state.hash || Date.parse(state.expiresAt) <= +now || !reserved || !constantTimeEqual(reserved.hash, hash) || reserved.until <= +now) throw invalid();
  const purpose = applyPatientClaim(current, email, passwordHash, now);
  current.termsVersion = LEGAL_VERSION; current.termsAcceptedAt = now.toISOString();
  reservations.delete(p.id);
  return { patient: current, purpose };
}

/** Starting a handoff never removes the guardian. Reissuing its code invalidates any old reservation. */
export async function startDependentHandoff(p: PatientRecord, cedula: string, email: string, codeHash: string, actorId: string, now = new Date()): Promise<RecoveryCodeState> {
  if (!p.isDependent || !isMigratableAge(p.birthDate)) throw invalid();
  const state: RecoveryCodeState = { hash: codeHash, createdAt: now.toISOString(), expiresAt: new Date(+now + RECOVERY_CODE_TTL_DAYS * 86_400_000).toISOString(), createdBy: actorId };
  const db = database();
  if (db) {
    const changed = await db.patient.updateMany({ where: { id: p.id, active: true, isDependent: true, guardianPatientId: p.guardianPatientId ?? null,
      guardianDoctorId: p.guardianDoctorId ?? null, birthDate: p.birthDate ? new Date(p.birthDate + "T00:00:00Z") : null }, data: {
      cedula, email, dependentHandoffAt: now, recoveryCodeHash: codeHash, recoveryCodeCreatedAt: now, recoveryCodeExpiresAt: new Date(state.expiresAt), recoveryCodeCreatedBy: actorId,
      claimReservationHash: null, claimReservationCodeHash: null, claimReservationUntil: null,
    } });
    if (changed.count !== 1) throw invalid();
  }
  applyDependentMigration(p, cedula, email);
  p.dependentHandoffAt = now.toISOString(); p.recoveryCode = state;
  reservations.delete(p.id);
  return state;
}
