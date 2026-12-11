/**
 * Canonical JSON (sorted keys, normalized values) and SHA-256 helpers, used to
 * hash payloads deterministically for the audit chain and approvals.
 */
import { createHash } from "node:crypto";

/** Canonical JSON: object keys sorted recursively, no whitespace, undefined dropped, Dates → ISO. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(normalize(value));
}

/** Recursively sorts object keys and normalizes dates/undefined so equal data hashes equally. */
function normalize(v: unknown): unknown {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map((x) => (x === undefined ? null : normalize(x)));
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "number" && !Number.isFinite(v)) return null;
  if (typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as object).sort()) {
      const x = (v as Record<string, unknown>)[k];
      if (x !== undefined) out[k] = normalize(x);
    }
    return out;
  }
  return v;
}

/** Hex SHA-256 of a UTF-8 string. */
export function sha256Hex(s: string): string {
  return createHash("sha256").update(s, "utf8").digest("hex");
}
