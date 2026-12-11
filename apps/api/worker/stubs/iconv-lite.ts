// Workers bundle: iconv-lite's streaming half is disabled by its "browser" field, which breaks
// its init. Express/body-parser/raw-body only need these calls; TextDecoder covers the charsets.
import { Buffer } from "node:buffer";

/** Normalized encoding label. */
function label(enc?: string): string {
  const e = String(enc || "utf8").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (e === "utf8") return "utf-8";
  if (e === "latin1" || e === "binary" || e === "iso88591") return "iso-8859-1";
  if (e === "ucs2" || e === "utf16le") return "utf-16le";
  return String(enc);
}
/** Node Buffer encoding for a label. */
function nodeEnc(enc?: string): BufferEncoding {
  const l = label(enc);
  return l === "iso-8859-1" ? "latin1" : l === "utf-16le" ? "utf16le" : "utf8";
}
/** Whether an encoding is supported. */
export function encodingExists(enc: string): boolean {
  try {
    new TextDecoder(label(enc));
    return true;
  } catch {
    return false;
  }
}
/** Decodes bytes. */
export function decode(buf: Uint8Array, enc?: string): string {
  return new TextDecoder(label(enc)).decode(buf);
}
/** Decoder object. */
export function getDecoder(enc?: string) {
  const d = new TextDecoder(label(enc));
  return { write: (b: Uint8Array) => d.decode(b, { stream: true }), end: () => d.decode() };
}
/** Encodes text. */
export function encode(str: string, enc?: string): Buffer {
  return Buffer.from(str, nodeEnc(enc));
}
/** Encoder object. */
export function getEncoder(enc?: string) {
  return { write: (s: string) => Buffer.from(s, nodeEnc(enc)), end: () => undefined };
}
export default { encodingExists, decode, getDecoder, encode, getEncoder };
