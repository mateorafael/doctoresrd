/** Auxiliares B2 — token, TOTP (RFC 6238 with node:crypto, decision 10) and password policy helpers. */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { COMMON_PASSWORDS_RAW } from "./commonPasswords";

/** Hex SHA-256 of a UTF-8 string. */
export const sha256 = (s: string): string => createHash("sha256").update(s, "utf8").digest("hex");
/** 32 random bytes, URL-safe. Only sha256(token) is stored. */
export const newToken = (): string => randomBytes(32).toString("base64url");
/** Random, URL-safe id with a readable prefix. */
export const newId = (prefix: string): string => `${prefix}-${randomBytes(12).toString("base64url")}`;

/** Constant-time string comparison (avoids timing attacks on secrets). */
function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// ---------- Password policy (spec B2.3b: ≥ 12 chars, local common list) ----------
let common: Set<string> | null = null;
/** Lazily built set of very common passwords that are always rejected. */
function commonSet(): Set<string> {
  if (!common) common = new Set(COMMON_PASSWORDS_RAW.split("\n").map((s) => s.trim()).filter(Boolean));
  return common;
}
const PASSWORD_MIN = 12;
const PASSWORD_MAX = 128;
/** null = OK, else a Spanish message. `personal` = name/email/cédula parts that must not be the password. */
export function passwordProblem(pw: unknown, personal: string[] = []): string | null {
  if (typeof pw !== "string" || pw.length < PASSWORD_MIN) return `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres.`;
  if (pw.length > PASSWORD_MAX) return `La contraseña no puede pasar de ${PASSWORD_MAX} caracteres.`;
  const low = pw.toLowerCase();
  if (commonSet().has(low)) return "Esa contraseña es muy común. Elige otra.";
  if (/^(.)\1+$/.test(pw) || /^(.{1,4})\1+$/.test(low)) return "La contraseña es demasiado repetitiva.";
  if ("01234567890123456789abcdefghijklmnopqrstuvwxyz".includes(low) || "qwertyuiopasdfghjklzxcvbnm".includes(low))
    return "La contraseña es una secuencia simple.";
  for (const p of personal) {
    const v = (p ?? "").toLowerCase().replace(/\s+/g, "");
    if (v.length >= 4 && low.replace(/\s+/g, "").includes(v)) return "La contraseña no puede contener tu nombre, correo o cédula.";
  }
  return null;
}

// ---------- TOTP (RFC 6238: SHA-1, 6 digits, 30 s, ±1 step) ----------
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** RFC 4648 base32 (used by authenticator apps for TOTP secrets). */
function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
/** Decodes RFC 4648 base32 (ignores spaces and padding). */
export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const c of clean) {
    value = (value << 5) | B32.indexOf(c);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
/** New random 160-bit TOTP secret, base32 encoded. */
export const newTotpSecret = (): string => base32Encode(randomBytes(20));
/** HOTP code (RFC 4226) for a counter. */
export function hotp(secret: Buffer, counter: number): string {
  const c = Buffer.alloc(8);
  c.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", secret).update(c).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, "0");
}
/** Current 6-digit TOTP code (RFC 6238, 30-second steps). */
export function totp(secretB32: string, now = Date.now()): string {
  return hotp(base32Decode(secretB32), Math.floor(now / 30_000));
}
/** Returns the matched time step (to block replays) or null. */
export function verifyTotp(secretB32: string, code: unknown, now = Date.now(), lastStep?: number | null): number | null {
  if (typeof code !== "string" || !/^\d{6}$/.test(code.trim())) return null;
  const key = base32Decode(secretB32);
  const step = Math.floor(now / 30_000);
  for (const d of [0, -1, 1]) {
    const s = step + d;
    if (lastStep != null && s <= lastStep) continue;
    if (safeEqual(hotp(key, s), code.trim())) return s;
  }
  return null;
}
/** otpauth:// URI shown as a QR code to set up an authenticator app. */
export function otpauthUri(secretB32: string, account: string): string {
  return `otpauth://totp/${encodeURIComponent(`DoctoresRD:${account}`)}?secret=${secretB32}&issuer=DoctoresRD&algorithm=SHA1&digits=6&period=30`;
}
/** 10 one-time recovery codes "xxxx-xxxx"; only sha256 is stored. */
export function newRecoveryCodes(n = 10): string[] {
  return Array.from({ length: n }, () => {
    const s = randomBytes(5).toString("hex");
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}
/** Normalizes a typed recovery code (case, spaces and dashes don't matter). */
export const normalizeRecoveryCode = (c: string): string => c.trim().toLowerCase().replace(/[^0-9a-f]/g, "");
