/**
 * Redaction helpers shared by the logger, the event log and client error reports.
 * Never keep passwords, tokens, secrets, card data or full emails/phones.
 */

export const REDACTED = "[REDACTED]";

/** Keys whose values are always dropped. */
const SECRET_KEY =
  /pass(word)?|pwd|token|secret|authorization|cookie|api[-_]?key|signature|card|cvc|cvv|iban|exp_?(month|year)|client[-_]?secret|access[-_]?code|^otp$|reset[-_]?url/i;
/** URL-ish keys: query string and hash are dropped (tokens, search terms). */
const URL_KEY = /(url|href|link|path)$/i;
/** Id-like keys (requestId, doctorId…) keep their value (only secrets are dropped). */
const ID_KEY = /(^id$|Id$|_id$)/;
/** Keys whose values are emails (masked, not dropped). */
const EMAIL_KEY = /e-?mail/i;
/** Keys whose values are phone numbers (masked to the last 2 digits). */
const PHONE_KEY = /phone|tel[eé]fono|whatsapp|mobile|celular/i;

const EMAIL_RE = /([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g;
const BEARER_RE = /\b(Bearer)\s+[A-Za-z0-9\-._~+/]+=*/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const STRIPE_KEY_RE = /\b(sk|rk|pk|whsec|re)_(live|test)?_?[A-Za-z0-9]{8,}\b/g;
/** 13–19 digit runs (with optional spaces/dashes) that pass Luhn look like card numbers. */
const CARD_RE = /\b(?:\d[ -]?){12,18}\d\b/g;
/** 7–15 digit phone-like runs (after cards are removed). */
const PHONE_RE = /\+?\d[\d\s().-]{5,}\d/g;
const DATE_LIKE = /^\d{4}-\d{2}-\d{2}/;

/** Luhn check, to spot card numbers. */
export function passesLuhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

/** "maria.fernandez@example.com" → "ma***@example.com". */
export function maskEmail(value: string): string {
  const trimmed = value.trim();
  const at = trimmed.lastIndexOf("@");
  if (at < 1) return trimmed ? `${trimmed.slice(0, 2)}***` : "";
  const local = trimmed.slice(0, at);
  return `${local.slice(0, Math.min(2, local.length))}***${trimmed.slice(at)}`;
}

/** "809-555-1234" → "***34". */
function maskPhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  return digits.length ? `***${digits.slice(-2)}` : "";
}

/** Scrub secrets and personal data out of free text (error messages, stacks, URLs). */
export function redactText(value: string, maxLength = 2000): string {
  let out = String(value);
  out = out.replace(BEARER_RE, `$1 ${REDACTED}`);
  out = out.replace(JWT_RE, REDACTED);
  out = out.replace(STRIPE_KEY_RE, REDACTED);
  out = out.replace(EMAIL_RE, (m) => maskEmail(m));
  out = out.replace(CARD_RE, (m) => {
    const digits = m.replace(/\D/g, "");
    return digits.length >= 13 && passesLuhn(digits) ? "[CARD]" : m;
  });
  out = out.replace(PHONE_RE, (m) => {
    if (DATE_LIKE.test(m)) return m;
    const n = m.replace(/\D/g, "").length;
    return n >= 7 && n <= 15 ? maskPhone(m) : m;
  });
  if (out.length > maxLength) out = `${out.slice(0, maxLength)}…`;
  return out;
}

/** Drop query string + hash from a URL/path (they can carry tokens or search terms). */
export function stripQuery(url: string): string {
  const s = String(url);
  const cut = s.search(/[?#]/);
  return cut === -1 ? s : s.slice(0, cut);
}

/**
 * Deep copy with secrets removed, emails/phones masked, long strings cut,
 * and depth/size bounded. Safe to store and to show in the admin Registro.
 */
export function redactValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactText(value, 1000);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    return { name: value.name, message: redactText(value.message, 1000) };
  }
  if (depth >= 5) return "[…]";
  if (Array.isArray(value)) {
    const items = value.slice(0, 50).map((v) => redactValue(v, depth + 1));
    if (value.length > 50) items.push(`[+${value.length - 50} más]`);
    return items;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    let n = 0;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (++n > 60) {
        out["…"] = "[truncado]";
        break;
      }
      if (SECRET_KEY.test(k)) {
        out[k] = v === undefined || v === null || v === "" ? v : REDACTED;
      } else if (ID_KEY.test(k) && typeof v === "string") {
        out[k] = v.slice(0, 200);
      } else if (URL_KEY.test(k) && typeof v === "string") {
        out[k] = redactText(stripQuery(v), 500);
      } else if (EMAIL_KEY.test(k) && typeof v === "string") {
        out[k] = maskEmail(v);
      } else if (PHONE_KEY.test(k) && (typeof v === "string" || typeof v === "number")) {
        out[k] = maskPhone(String(v));
      } else {
        out[k] = redactValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}
