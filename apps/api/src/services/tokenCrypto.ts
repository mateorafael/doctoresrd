/**
 * Encryption at rest for secrets stored in Postgres (Google Calendar refresh
 * tokens) — AES-256-GCM with TOKEN_ENCRYPTION_KEY (32 bytes, hex or base64).
 *
 * Format: "enc:v1:<iv b64url>:<tag b64url>:<ciphertext b64url>".
 *
 * Migration-safe: values without the "enc:v1:" prefix are legacy plaintext and
 * are still read (and re-written encrypted on the next save). Without a key
 * (local dev / tests) values pass through unchanged; production refuses to start
 * without the key (config/security.ts).
 */
import { createCipheriv, createDecipheriv, randomBytes } from "crypto";

const ENC_PREFIX = "enc:v1:";

/** Parses the 32-byte encryption key (base64 or hex). */
export function parseEncryptionKey(raw: string | undefined): Buffer | null {
  const v = raw?.trim();
  if (!v) return null;
  if (/^[0-9a-f]{64}$/i.test(v)) return Buffer.from(v, "hex");
  const b = Buffer.from(v, "base64");
  return b.length === 32 ? b : null;
}

/** Current key, or null when not configured. */
function currentKey(): Buffer | null {
  return parseEncryptionKey(process.env.TOKEN_ENCRYPTION_KEY);
}

/** Whether a value is already encrypted. */
export function isEncryptedSecret(value: string): boolean {
  return value.startsWith(ENC_PREFIX);
}

/** Encrypt (random IV every call). Returns the input unchanged when no key is configured. */
export function encryptSecret(plaintext: string, key: Buffer | null = currentKey()): string {
  if (!key) return plaintext;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString("base64url")}:${tag.toString("base64url")}:${ct.toString("base64url")}`;
}

/**
 * Decrypt a stored value. Legacy plaintext is returned as is. Throws when the
 * value is encrypted but the key is missing/wrong or the data was tampered with.
 */
export function decryptSecret(stored: string, key: Buffer | null = currentKey()): string {
  if (!isEncryptedSecret(stored)) return stored;
  if (!key) throw new Error("TOKEN_ENCRYPTION_KEY is required to read an encrypted token");
  const [ivB64, tagB64, ctB64] = stored.slice(ENC_PREFIX.length).split(":");
  if (!ivB64 || !tagB64 || ctB64 === undefined) throw new Error("Malformed encrypted token");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ctB64, "base64url")), decipher.final()]).toString("utf8");
}

/**
 * Stable encryption for the persistence diff: the same plaintext maps to the same
 * stored ciphertext for the life of the process (so an unchanged token is not
 * re-written on every flush). Seeded on load with the ciphertext read from the DB.
 */
const stableCipher = new Map<string, string>();

/** Deterministic encryption, so equal values can be looked up (e.g. cédula). */
export function encryptSecretStable(plaintext: string): string {
  const key = currentKey();
  if (!key) return plaintext;
  const cached = stableCipher.get(plaintext);
  if (cached) return cached;
  const enc = encryptSecret(plaintext, key);
  stableCipher.set(plaintext, enc);
  return enc;
}

/** Remember the stored ciphertext of a token just loaded from the database. */
export function rememberStoredCiphertext(plaintext: string, stored: string): void {
  if (isEncryptedSecret(stored)) stableCipher.set(plaintext, stored);
}

/** Test hook: resets the cached cipher. */
export function resetStableCipherForTests(): void {
  stableCipher.clear();
}
