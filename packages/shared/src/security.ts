/**
 * Security helpers shared by the API and the web app (security hardening).
 */

/* ----------------------------- passwords ----------------------------- */

export const PASSWORD_MIN_LENGTH = 10;
/** Upper bound in characters; bcrypt also only uses the first 72 bytes. */
export const PASSWORD_MAX_LENGTH = 128;
/** bcrypt only uses the first 72 bytes. */
export const PASSWORD_MAX_BYTES = 72;

/** A few of the most common breached passwords (case-insensitive). */
const COMMON_PASSWORDS = new Set([
  "password",
  "password1",
  "password12",
  "password123",
  "password1234",
  "contraseña",
  "contrasena",
  "contrasena123",
  "contraseña123",
  "1234567890",
  "12345678910",
  "123456789",
  "0123456789",
  "qwertyuiop",
  "qwerty1234",
  "qwerty12345",
  "1q2w3e4r5t",
  "iloveyou12",
  "doctoresrd",
  "doctoresrd1",
  "doctoresrd123",
  "abcdefghij",
  "abc1234567",
  "admin12345",
  "administrador",
  "welcome123",
  "bienvenido",
  "bienvenido1",
]);

/** Password policy errors. */
export type PasswordPolicyCode =
  | "PASSWORD_TOO_SHORT"
  | "PASSWORD_TOO_LONG"
  | "PASSWORD_TOO_COMMON"
  | "PASSWORD_SAME_AS_EMAIL";

/** Password policy result. */
export type PasswordPolicyResult = { ok: true } | { ok: false; code: PasswordPolicyCode; message: string };

/** UTF-8 byte length. */
function utf8Bytes(s: string): number {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
}

/** New-password policy: 10–128 chars (≤72 bytes), not a common password, not the email. */
export function checkPasswordPolicy(password: unknown, email?: string): PasswordPolicyResult {
  const p = typeof password === "string" ? password : "";
  if (p.length < PASSWORD_MIN_LENGTH) {
    return {
      ok: false,
      code: "PASSWORD_TOO_SHORT",
      message: `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.`,
    };
  }
  if (p.length > PASSWORD_MAX_LENGTH || utf8Bytes(p) > PASSWORD_MAX_BYTES) {
    return {
      ok: false,
      code: "PASSWORD_TOO_LONG",
      message: `La contraseña es demasiado larga (máximo ${PASSWORD_MAX_BYTES} caracteres simples).`,
    };
  }
  const lower = p.toLowerCase();
  if (COMMON_PASSWORDS.has(lower) || new Set(lower).size <= 2) {
    return {
      ok: false,
      code: "PASSWORD_TOO_COMMON",
      message: "Esa contraseña es muy común. Elige otra más difícil de adivinar.",
    };
  }
  const e = (email ?? "").trim().toLowerCase();
  if (e && (lower === e || lower === e.split("@")[0])) {
    return {
      ok: false,
      code: "PASSWORD_SAME_AS_EMAIL",
      message: "La contraseña no puede ser igual a tu correo.",
    };
  }
  return { ok: true };
}

/* -------------------------------- URLs -------------------------------- */

/**
 * Returns the URL when it is an absolute http(s) URL without credentials,
 * else null. Use before rendering user-supplied links (blocks javascript:,
 * data:, vbscript:, protocol-relative tricks…).
 */
export function safeHttpUrl(raw: unknown, maxLength = 2048): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim();
  if (!v || v.length > maxLength) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\s]/.test(v)) return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  return u.toString();
}
