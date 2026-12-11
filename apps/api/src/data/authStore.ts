/**
 * Doctor/admin credential store (Step 12). In database mode (Step 16) the
 * credentials are a cache of doctors.email / doctors.passwordHash and the reset
 * tokens of password_reset_tokens (see data/persistence).
 * Admin login stays env-based (ADMIN_USERNAME / ADMIN_PASSWORD).
 */
import { createHash, randomBytes, timingSafeEqual } from "crypto";
import bcrypt from "bcryptjs";
import { bookings, doctors, nextId, reviews } from "./fake";
import { deleteSubscriptionRecord } from "./billingStore";
import { setPaymentGraceUntil } from "./planGrace";
import { clearBookingEventId, clearCalendarConnection } from "./calendarStore";
import type { DoctorProfile } from "@doctoresrd/shared";
import { LEGAL_VERSION } from "@doctoresrd/shared";
import { seedDemoInMemory, useFakeData } from "../config/dataMode";
import { setSessionCheck } from "../middleware/auth";

const BCRYPT_ROUNDS = 10;
/** Demo password for seeded fake doctors — documented in README. */
export const DEMO_DOCTOR_PASSWORD = "password123";

/** Defaults for v1/fake — override via ADMIN_USERNAME / ADMIN_PASSWORD in production. */
export const DEFAULT_ADMIN_USERNAME = "admin";
/** Fallback admin password for local/demo use only (production sets ADMIN_PASSWORD). */
export const DEFAULT_ADMIN_PASSWORD = "ColegioDuarte1!";

/** Doctor login credentials (bcrypt hash) linked to a doctor profile. */
export type DoctorCredential = {
  doctorId: string;
  email: string;
  passwordHash: string;
  /** Bumped by a password reset: older login tokens are rejected. */
  sessionVersion?: number;
  /** LEGAL_VERSION accepted (Términos + Privacidad) and when. */
  termsVersion?: string | null;
  termsAcceptedAt?: string | null;
};

type AdminCredential = {
  id: string;
  username: string;
};

/** All doctor credentials. */
export const doctorCredentials: DoctorCredential[] = [];
/** Legacy in-memory admin row (env credentials are source of truth for login). */
const adminCredentials: AdminCredential[] = [];

/** One-time doctor password reset token (hash only). */
export type PasswordResetToken = {
  token: string;
  doctorId: string;
  expiresAt: number;
};

/** Pending doctor password reset tokens. */
export const passwordResetTokens: PasswordResetToken[] = [];

/** doctorId → signup instant (ISO). Filled when a doctor registers and when the DB loads; absent for demo doctors. */
export const doctorCreatedAt = new Map<string, string>();
/** Last DB modification time per doctor (public: used for sitemap lastmod). */
export const doctorUpdatedAt = new Map<string, string>();

let seeded = false;

/** Admin username from the environment (default "admin"). */
export function getAdminUsername(): string {
  const v = process.env.ADMIN_USERNAME?.trim();
  return v || DEFAULT_ADMIN_USERNAME;
}

/** Admin password from the environment (falls back to the dev default). */
export function getAdminPassword(): string {
  const v = process.env.ADMIN_PASSWORD;
  if (v === undefined) {
    // Database mode in production never falls back to the documented default:
    // without ADMIN_PASSWORD the admin login is disabled.
    if (!useFakeData && process.env.NODE_ENV === "production") return "";
    return DEFAULT_ADMIN_PASSWORD;
  }
  return v;
}

/** Validate admin username/password against ADMIN_USERNAME / ADMIN_PASSWORD (env defaults). */
export function validateAdminLogin(
  username: string,
  password: string
): boolean {
  const u = String(username ?? "").trim();
  const p = String(password ?? "");
  if (!u || !p) return false;
  const expectedPassword = getAdminPassword();
  if (!expectedPassword) return false;
  // Constant-time comparisons (no early exit that leaks which part was wrong).
  // The username is case-insensitive: phone keyboards capitalize the first letter
  // ("Admin"), which used to lock Rafael out on mobile. The password stays exact.
  const userOk = constantTimeEqual(u.toLowerCase(), getAdminUsername().trim().toLowerCase());
  const passOk = constantTimeEqual(p, expectedPassword);
  return userOk && passOk;
}

/** Compare two strings in constant time (via fixed-length SHA-256 digests). */
export function constantTimeEqual(a: string, b: string): boolean {
  const da = createHash("sha256").update(String(a), "utf8").digest();
  const db = createHash("sha256").update(String(b), "utf8").digest();
  return timingSafeEqual(da, db);
}

/** Reset tokens are stored as SHA-256 hashes; only the emailed/shared link has the raw token. */
export function hashResetToken(token: string): string {
  return createHash("sha256").update(`doctoresrd-reset:${token}`, "utf8").digest("hex");
}

/** Sync seed so routes work immediately after import. */
export function ensureAuthSeeded(): void {
  if (seeded) return;
  seeded = true;
  // Database mode: credentials are loaded from Postgres, never demo passwords.
  if (!seedDemoInMemory) return;

  const hash = bcrypt.hashSync(DEMO_DOCTOR_PASSWORD, BCRYPT_ROUNDS);
  for (const d of doctors) {
    if (!d.email) continue;
    doctorCredentials.push({
      doctorId: d.id,
      email: d.email.toLowerCase(),
      passwordHash: hash,
      // Demo / e2e doctors have accepted the current Términos (no re-accept modal in dev).
      termsVersion: LEGAL_VERSION,
      termsAcceptedAt: new Date().toISOString(),
    });
  }

  adminCredentials.push({
    id: "admin-1",
    username: getAdminUsername(),
  });
}

ensureAuthSeeded();

/** bcrypt hash of a password. */
export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

/** Checks a password against a bcrypt hash. */
export async function verifyPassword(
  password: string,
  passwordHash: string
): Promise<boolean> {
  return bcrypt.compare(password, passwordHash);
}

/** Finds doctor credentials by login email (case-insensitive). */
export function findDoctorCredByEmail(
  email: string
): DoctorCredential | undefined {
  const key = email.toLowerCase();
  return doctorCredentials.find((c) => c.email === key);
}


/**
 * Register a new doctor user + profile row in the fake doctors list.
 * Documented shape for Prisma Doctor create later.
 */
export async function registerDoctorUser(input: {
  email: string;
  password: string;
  name: string;
}): Promise<DoctorProfile> {
  const email = input.email.toLowerCase().trim();
  if (findDoctorCredByEmail(email)) {
    throw Object.assign(new Error("Email already registered"), {
      code: "EMAIL_TAKEN",
    });
  }

  const id = nextId("doc");
  const passwordHash = await hashPassword(input.password);

  const profile: DoctorProfile = {
    id,
    name: input.name.trim(),
    email,
    gender: null,
    specialtyId: "spec-general",
    specialtyName: "General Practice",
    specialtyNameEs: "Medicina general",
    ratingsAvg: 0,
    ratingsCount: 0,
    isBoosted: false,
    boostExpiresAt: null,
    scheduleFullness: 0,
    active: true,
    subscriptionStatus: "none",
    verificationStatus: "none",
    bio: undefined,
    education: [],
    languages: ["es"],
    locations: [],
    hours: [],
  };

  doctors.push(profile);
  doctorCreatedAt.set(id, new Date().toISOString());
  doctorCredentials.push({ doctorId: id, email, passwordHash });
  return profile;
}

/** Changes a doctor's login email (rejects one already in use). */
export function updateDoctorEmail(
  doctorId: string,
  newEmail: string
): DoctorProfile {
  const email = newEmail.toLowerCase().trim();
  if (!email || !email.includes("@")) {
    throw Object.assign(new Error("Invalid email"), { code: "INVALID_EMAIL" });
  }
  const doc = doctors.find((d) => d.id === doctorId);
  if (!doc) {
    throw Object.assign(new Error("Doctor not found"), { code: "DOCTOR_NOT_FOUND" });
  }
  const takenCred = doctorCredentials.find(
    (c) => c.email === email && c.doctorId !== doctorId
  );
  const takenDoc = doctors.find(
    (d) => d.email?.toLowerCase() === email && d.id !== doctorId
  );
  if (takenCred || takenDoc) {
    throw Object.assign(new Error("Email already in use"), { code: "EMAIL_TAKEN" });
  }
  const cred = doctorCredentials.find((c) => c.doctorId === doctorId);
  if (cred) cred.email = email;
  doc.email = email;
  return doc;
}

/** Creates a password reset token for a doctor and returns the raw token (emailed, never stored). */
export function createPasswordReset(
  doctorId: string
): { resetUrl: string; token: string; expiresAt: string } {
  const doc = doctors.find((d) => d.id === doctorId);
  if (!doc) {
    throw Object.assign(new Error("Doctor not found"), { code: "DOCTOR_NOT_FOUND" });
  }
  const cred = doctorCredentials.find((c) => c.doctorId === doctorId);
  if (!cred) {
    throw Object.assign(new Error("Doctor has no login credentials"), {
      code: "NO_CREDENTIALS",
    });
  }
  const token = randomBytes(24).toString("hex");
  const expiresAt = Date.now() + 60 * 60 * 1000; // 1h
  for (let i = passwordResetTokens.length - 1; i >= 0; i--) {
    if (passwordResetTokens[i].doctorId === doctorId) {
      passwordResetTokens.splice(i, 1);
    }
  }
  passwordResetTokens.push({ token: hashResetToken(token), doctorId, expiresAt });
  const frontend =
    process.env.FRONTEND_URL?.split(",")[0]?.trim() || "http://localhost:5173";
  const resetUrl = `${frontend.replace(/\/$/, "")}/doctor?resetToken=${token}`;
  return {
    resetUrl,
    token,
    expiresAt: new Date(expiresAt).toISOString(),
  };
}

/**
 * Consume a password-reset token: single use, 1 h expiry. Returns the doctor id
 * whose password was changed, or throws INVALID_RESET_TOKEN.
 */
export async function consumePasswordReset(rawToken: string, newPassword: string): Promise<string> {
  const now = Date.now();
  // Drop expired tokens first.
  for (let i = passwordResetTokens.length - 1; i >= 0; i--) {
    if (passwordResetTokens[i].expiresAt <= now) passwordResetTokens.splice(i, 1);
  }
  const hashed = hashResetToken(String(rawToken ?? ""));
  const entry = passwordResetTokens.find((t) => constantTimeEqual(t.token, hashed));
  const cred = entry ? doctorCredentials.find((c) => c.doctorId === entry.doctorId) : undefined;
  if (!entry || !cred) {
    throw Object.assign(new Error("Invalid or expired reset token"), { code: "INVALID_RESET_TOKEN" });
  }
  cred.passwordHash = await hashPassword(newPassword);
  cred.sessionVersion = doctorSessionVersion(cred) + 1;
  for (let i = passwordResetTokens.length - 1; i >= 0; i--) {
    if (passwordResetTokens[i].doctorId === entry.doctorId) passwordResetTokens.splice(i, 1);
  }
  return entry.doctorId;
}

/** Seeded demo doctors (fake data) can't be deleted; restart restores them anyway. */
const SEED_DOCTOR_IDS = new Set(["doc-1", "doc-2", "doc-3", "doc-4", "doc-5", "doc-6", "doc-7"]);

/**
 * Admin: delete a doctor account (item 20 — clean up test sign-ups on the in-memory
 * production store). Refused for seeded demo doctors and for doctors with bookings.
 */
export function deleteDoctorAccount(doctorId: string): void {
  const idx = doctors.findIndex((d) => d.id === doctorId);
  if (idx < 0) {
    throw Object.assign(new Error("Doctor not found"), { code: "DOCTOR_NOT_FOUND" });
  }
  if (SEED_DOCTOR_IDS.has(doctorId)) {
    throw Object.assign(new Error("Seeded demo doctors can't be deleted"), {
      code: "SEED_DOCTOR",
    });
  }
  // Only cancelled bookings may go with the account (test sign-ups, demo bookings).
  // Any pending/confirmed/completed booking is real history: deactivate instead.
  if (bookings.some((b) => b.doctorId === doctorId && b.status !== "cancelled")) {
    throw Object.assign(new Error("Doctor has bookings; deactivate instead"), {
      code: "HAS_BOOKINGS",
    });
  }
  doctors.splice(idx, 1);
  // Cancelled bookings are deleted with the doctor (the DB FK cascades the same
  // way); their Google Calendar events were already removed on cancellation.
  for (let i = bookings.length - 1; i >= 0; i--) {
    if (bookings[i].doctorId === doctorId) {
      clearBookingEventId(bookings[i].id);
      bookings.splice(i, 1);
    }
  }
  clearCalendarConnection(doctorId);
  for (let i = doctorCredentials.length - 1; i >= 0; i--) {
    if (doctorCredentials[i].doctorId === doctorId) doctorCredentials.splice(i, 1);
  }
  for (let i = passwordResetTokens.length - 1; i >= 0; i--) {
    if (passwordResetTokens[i].doctorId === doctorId) passwordResetTokens.splice(i, 1);
  }
  for (let i = reviews.length - 1; i >= 0; i--) {
    if (reviews[i].doctorId === doctorId) reviews.splice(i, 1);
  }
  deleteSubscriptionRecord(doctorId);
  setPaymentGraceUntil(doctorId, null);
}

/** Doctor tokens carry this; a password reset bumps it so older tokens stop working. */
export function doctorSessionVersion(cred: Pick<DoctorCredential, "sessionVersion"> | undefined): number {
  return cred?.sessionVersion ?? 0;
}

setSessionCheck("doctor", (sub, sv) => {
  const cred = doctorCredentials.find((c) => c.doctorId === sub);
  if (!cred) return true; // unknown / seeded ids are handled by each route
  return sv >= doctorSessionVersion(cred);
});
