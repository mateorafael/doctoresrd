/**
 * Blind index: a keyed HMAC of a normalized value (e.g. an email) so it can be
 * searched by equality without storing the value in clear text.
 */
import { createHmac } from "node:crypto";

/**
 * Blind index (HMAC-SHA256 keyed by BLIND_INDEX_KEY, 32+ bytes hex/base64) to look
 * up / enforce uniqueness of a cédula without decrypting it (decision 4: only staff
 * and signer cédulas; patient cédulas unchanged). The value itself is encrypted with
 * db/fieldCrypto (FIELD_ENCRYPTION_KEY). In production a missing key throws.
 */
const DEV_KEY = Buffer.from("drd-dev-blind-index-key-not-for-production!!", "utf8");

/** HMAC key from the environment (required in production; a fixed dev key otherwise). */
function key(env: NodeJS.ProcessEnv = process.env): Buffer {
  const raw = (env.BLIND_INDEX_KEY ?? "").trim();
  if (raw) {
    const b = /^[0-9a-f]{64,}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
    if (b.length >= 32) return b;
    throw new Error("BLIND_INDEX_KEY must be at least 32 bytes");
  }
  if ((env.NODE_ENV ?? "").trim() === "production") throw new Error("BLIND_INDEX_KEY is required in production");
  return DEV_KEY;
}

/** Domain-separated: blindIndex("cedula", "00112345678"). Input is normalized to digits for cédulas. */
export function blindIndex(domain: string, value: string, env: NodeJS.ProcessEnv = process.env): string {
  const v = domain === "cedula" ? value.replace(/\D/g, "") : value.trim().toLowerCase();
  return createHmac("sha256", key(env)).update(`${domain}\u0000${v}`, "utf8").digest("hex");
}
