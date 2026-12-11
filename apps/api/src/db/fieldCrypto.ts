/**
 * App-level AES-256-GCM for clinical fields and uploaded files (FIELD_ENCRYPTION_KEY,
 * env only). Transparent via a Prisma client extension (db/prisma.ts): writes are
 * encrypted, reads are decrypted by prefix, so legacy plaintext rows still read.
 *   text : "enc:f1:<iv>:<tag>:<ct>" (base64url)
 *   Json : the JSON value stored as that same string (JSON-encoded inside)
 *   bytes: "DRDE1" | iv(12) | tag(16) | ct
 * No key -> pass-through (dev/tests). Cédula stays plaintext (lookups by cédula).
 * Backfill: src/scripts/encryptFields.ts.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "crypto";
import { parseEncryptionKey } from "../services/tokenCrypto";

const TXT = "enc:f1:";
const JSN = "encj:f1:";
const BIN = Buffer.from("DRDE1");

/** Model -> encrypted fields (kind). */
export const ENCRYPTED_FIELDS: Record<string, Record<string, "text" | "json" | "bytes" | "list">> = {
  medicalRecordEntry: { body: "text", data: "json", resultsAccessCode: "text", resultsNote: "text" },
  recordAttachment: { data: "bytes" },
  mediaAsset: { data: "bytes" },
  referral: { note: "text" },
  patient: { medicalConditions: "list", allergies: "list", continuousMedications: "list" },
};

/** AES-256 key for field encryption (null when not configured). */
export const fieldKey = (): Buffer | null => parseEncryptionKey(process.env.FIELD_ENCRYPTION_KEY);

/** AES-256-GCM encryption with a random IV. */
function seal(key: Buffer, plain: Buffer) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return { iv, tag: c.getAuthTag(), ct };
}
/** AES-256-GCM decryption (throws if the data was tampered with). */
function open(key: Buffer | null, iv: Buffer, tag: Buffer, ct: Buffer): Buffer {
  if (!key) throw new Error("FIELD_ENCRYPTION_KEY is required to read encrypted data");
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]);
}
/** Encrypts a string into a prefixed, base64 envelope. */
const encText = (key: Buffer, s: string, p = TXT) => {
  const { iv, tag, ct } = seal(key, Buffer.from(s, "utf8"));
  return p + [iv, tag, ct].map((b) => b.toString("base64url")).join(":");
};
/** Decrypts a prefixed envelope (plain values pass through). */
const decText = (key: Buffer | null, s: string, p: string) => {
  const [iv, tag, ct] = s.slice(p.length).split(":").map((x) => Buffer.from(x, "base64url"));
  return open(key, iv, tag, ct).toString("utf8");
};
/** True for binary values (Bytes columns). */
const isBin = (v: unknown): v is Uint8Array => v instanceof Uint8Array;

/** True when a value is already an encrypted envelope. */
export function isEncrypted(v: unknown): boolean {
  if (typeof v === "string") return v.startsWith(TXT) || v.startsWith(JSN);
  if (isBin(v)) return Buffer.from(v.buffer, v.byteOffset, Math.min(5, v.length)).equals(BIN);
  if (Array.isArray(v)) return v.length > 0 && v.every(isEncrypted);
  return false;
}

/** Encrypts one field value before it is written to Postgres. */
export function encryptValue(kind: string, v: unknown, key = fieldKey()): unknown {
  if (!key || v == null || isEncrypted(v)) return v;
  if (kind === "text" && typeof v === "string") return encText(key, v);
  if (kind === "list" && Array.isArray(v)) return v.map((x) => (typeof x === "string" && !isEncrypted(x) ? encText(key, x) : x));
  if (kind === "list" && v && typeof v === "object" && Array.isArray((v as { set?: unknown }).set))
    return { set: encryptValue("list", (v as { set: unknown[] }).set, key) };
  if (kind === "json") return encText(key, JSON.stringify(v), JSN);
  if (kind === "bytes" && isBin(v)) {
    const { iv, tag, ct } = seal(key, Buffer.from(v));
    return Buffer.concat([BIN, iv, tag, ct]);
  }
  return v;
}

/** Decrypt any value by prefix (works for nested includes regardless of model). */
export function decryptAny(v: unknown, key = fieldKey()): unknown {
  if (typeof v === "string") {
    if (v.startsWith(TXT)) return decText(key, v, TXT);
    if (v.startsWith(JSN)) return JSON.parse(decText(key, v, JSN));
    return v;
  }
  if (isBin(v)) {
    if (!isEncrypted(v)) return v;
    const b = Buffer.from(v);
    return open(key, b.subarray(5, 17), b.subarray(17, 33), b.subarray(33));
  }
  if (Array.isArray(v)) return v.map((x) => decryptAny(x, key));
  if (v && typeof v === "object" && !(v instanceof Date) && Object.getPrototypeOf(v) === Object.prototype) {
    const o = v as Record<string, unknown>;
    for (const k of Object.keys(o)) o[k] = decryptAny(o[k], key);
  }
  return v;
}

/** First letter to lowercase (Prisma model name → delegate name). */
const lc = (s: string) => s[0].toLowerCase() + s.slice(1);
/** Encrypt a write payload for `model`, including nested relation creates. */
export function encryptData(model: string, data: unknown, key = fieldKey()): unknown {
  if (!key || !data || typeof data !== "object") return data;
  if (Array.isArray(data)) return data.map((d) => encryptData(model, d, key));
  const spec = ENCRYPTED_FIELDS[lc(model)] ?? {};
  const o = { ...(data as Record<string, unknown>) };
  for (const [k, v] of Object.entries(o)) {
    if (spec[k]) o[k] = encryptValue(spec[k], v, key);
    else if (k === "attachments" && v && typeof v === "object") {
      const n = { ...(v as Record<string, unknown>) };
      if (n.create) n.create = encryptData("recordAttachment", n.create, key);
      if (n.createMany) n.createMany = { ...(n.createMany as object), data: encryptData("recordAttachment", (n.createMany as { data: unknown }).data, key) };
      o[k] = n;
    }
  }
  return o;
}

const WRITE_OPS = new Set(["create", "createMany", "createManyAndReturn", "update", "updateMany", "updateManyAndReturn", "upsert"]);
/** Args rewrite for a Prisma query extension. */
export function encryptArgs(model: string, operation: string, args: Record<string, unknown>): Record<string, unknown> {
  if (!WRITE_OPS.has(operation) || !fieldKey()) return args;
  const a = { ...args };
  if (a.data) a.data = encryptData(model, a.data);
  if (a.create) a.create = encryptData(model, a.create);
  if (a.update) a.update = encryptData(model, a.update);
  return a;
}
