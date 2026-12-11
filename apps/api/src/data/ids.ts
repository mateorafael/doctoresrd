/**
 * Random id generators for records created by the API.
 */
import { randomBytes } from "crypto";

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

/** `${prefix}-` + 14 random base36 chars (~72 bits), e.g. doc-k3j9x2m1q8zt0a. */
export function newEntityId(prefix: string): string {
  const bytes = randomBytes(14);
  let out = "";
  for (const b of bytes) out += ALPHABET[b % 36];
  return `${prefix}-${out}`;
}
