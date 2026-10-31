/** Field encryption helpers for Auxiliares (reuses db/fieldCrypto: AES-256-GCM, enc:f1:). */
import { decryptAny, encryptValue } from "../db/fieldCrypto";

export function encryptField(plain: string): string {
  return encryptValue("text", plain) as string;
}
export function decryptField(stored: string): string {
  return decryptAny(stored) as string;
}
