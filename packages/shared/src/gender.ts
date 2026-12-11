/**
 * Doctor gender: only "female" or "male". A doctor may leave it unset (null),
 * which is also what legacy "other" values were migrated to.
 */
export const GENDERS = ["female", "male"] as const;
/** Gender. */
export type Gender = (typeof GENDERS)[number];

/** True for a gender value. */
export function isGender(value: unknown): value is Gender {
  return value === "female" || value === "male";
}

/** Gender validation result. */
export type ParseGenderResult =
  | { ok: true; value: Gender | null }
  | { ok: false; code: "INVALID_GENDER" };

/**
 * Validate a gender coming from a client. Accepts "female", "male" or null
 * (unset). Anything else — including "other" — is rejected.
 */
export function parseGenderInput(value: unknown): ParseGenderResult {
  if (value === null) return { ok: true, value: null };
  if (isGender(value)) return { ok: true, value };
  return { ok: false, code: "INVALID_GENDER" };
}
