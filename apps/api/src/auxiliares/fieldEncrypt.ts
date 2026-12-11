/** Field encryption helpers for Auxiliares (reuses db/fieldCrypto: AES-256-GCM, enc:f1:). */
import { decryptAny, encryptValue } from "../db/fieldCrypto";

/** Encrypts a sensitive field at rest (AES-GCM via the shared field-encryption key). */
export function encryptField(plain: string): string {
  return encryptValue("text", plain) as string;
}
/** Decrypts a field produced by encryptField. */
export function decryptField(stored: string): string {
  return decryptAny(stored) as string;
}
