/**
 * In-memory doctor/admin credential store (Step 12).
 * Aligns with fake doctors where possible; Prisma Doctor.passwordHash later.
 */
import bcrypt from "bcryptjs";
import { doctors, nextId } from "./fake";
import type { DoctorProfile } from "@doctoresrd/shared";

const BCRYPT_ROUNDS = 10;
/** Demo password for seeded fake doctors — documented in README. */
export const DEMO_DOCTOR_PASSWORD = "password123";
export const DEMO_ADMIN_PASSWORD = "admin123";
export const DEMO_ADMIN_EMAIL = "admin@doctoresrd.com";

export type DoctorCredential = {
  doctorId: string;
  email: string;
  passwordHash: string;
};

export type AdminCredential = {
  id: string;
  email: string;
  passwordHash: string;
};

export const doctorCredentials: DoctorCredential[] = [];
export const adminCredentials: AdminCredential[] = [];

let seeded = false;

/** Sync seed so routes work immediately after import. */
export function ensureAuthSeeded(): void {
  if (seeded) return;
  seeded = true;

  const hash = bcrypt.hashSync(DEMO_DOCTOR_PASSWORD, BCRYPT_ROUNDS);
  for (const d of doctors) {
    if (!d.email) continue;
    doctorCredentials.push({
      doctorId: d.id,
      email: d.email.toLowerCase(),
      passwordHash: hash,
    });
  }

  adminCredentials.push({
    id: "admin-1",
    email: DEMO_ADMIN_EMAIL,
    passwordHash: bcrypt.hashSync(DEMO_ADMIN_PASSWORD, BCRYPT_ROUNDS),
  });
}

ensureAuthSeeded();

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(
  password: string,
  passwordHash: string
): Promise<boolean> {
  return bcrypt.compare(password, passwordHash);
}

export function findDoctorCredByEmail(
  email: string
): DoctorCredential | undefined {
  const key = email.toLowerCase();
  return doctorCredentials.find((c) => c.email === key);
}

export function findAdminCredByEmail(
  email: string
): AdminCredential | undefined {
  const key = email.toLowerCase();
  return adminCredentials.find((c) => c.email === key);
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
    gender: "other",
    specialtyId: "spec-general",
    specialtyName: "General Practice",
    specialtyNameEs: "Medicina general",
    city: "Santo Domingo",
    ratingsAvg: 0,
    ratingsCount: 0,
    isBoosted: false,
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
  doctorCredentials.push({ doctorId: id, email, passwordHash });
  return profile;
}
