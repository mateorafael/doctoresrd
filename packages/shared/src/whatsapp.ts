/**
 * Doctor WhatsApp number: optional, validated for Dominican / international format and
 * stored as digits WITH the country code ("18095551234"), the form wa.me expects.
 *
 * Canonical source: packages/shared/src/whatsapp.ts
 * Web mirror:       apps/web/src/utils/whatsapp.ts (byte-identical copy; a web test
 *                   fails if the two drift apart).
 *
 * Accepted input (spaces, dashes, dots and parentheses are ignored):
 *  - Dominican local, 10 digits: area code 809 / 829 / 849 + 7 digits → "1" is added.
 *  - Dominican with country code: "1 809 555 1234", "+1 (829) 555-1234".
 *  - International: must start with "+" or "00" (country code first), 8–15 digits,
 *    the first digit is never 0 (E.164).
 * Anything else (a bare 10-digit number from another country, letters, too short or
 * too long) is INVALID_WHATSAPP: we never guess a country.
 *
 * Pure TypeScript, no imports: keep it that way so the mirror stays trivial.
 */

export type WhatsappErrorCode = "INVALID_WHATSAPP";

/** Normalization result. */
export type NormalizeWhatsappResult =
  | { ok: true; value: string | undefined }
  | { ok: false; code: WhatsappErrorCode };

/** Max input length. */
export const WHATSAPP_MAX_INPUT_LENGTH = 32;

/** Dominican area codes. */
export const DR_AREA_CODES: readonly string[] = ["809", "829", "849"];

/** Digits with country code ("18095551234") or undefined when empty. */
export function normalizeWhatsapp(raw: unknown): NormalizeWhatsappResult {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== "string") return { ok: false, code: "INVALID_WHATSAPP" };
  const text = raw.trim();
  if (!text) return { ok: true, value: undefined };
  if (text.length > WHATSAPP_MAX_INPUT_LENGTH) return { ok: false, code: "INVALID_WHATSAPP" };
  if (!/^\+?[\d\s().-]+$/.test(text)) return { ok: false, code: "INVALID_WHATSAPP" };
  const plus = text.startsWith("+");
  let digits = text.replace(/\D/g, "");
  let international = plus;
  if (!international && digits.startsWith("00")) {
    digits = digits.slice(2);
    international = true;
  }
  if (!digits) return { ok: false, code: "INVALID_WHATSAPP" };

  if (!international) {
    if (digits.length === 10 && DR_AREA_CODES.includes(digits.slice(0, 3))) digits = `1${digits}`;
    else if (digits.length === 11 && digits.startsWith("1") && DR_AREA_CODES.includes(digits.slice(1, 4))) {
      /* already with country code */
    } else return { ok: false, code: "INVALID_WHATSAPP" };
  }
  if (digits.startsWith("0") || digits.length < 8 || digits.length > 15) return { ok: false, code: "INVALID_WHATSAPP" };
  // +1 numbers (NANP) are always 11 digits: area code (not starting 0/1) + 7 digits.
  if (digits.startsWith("1") && (digits.length !== 11 || /^1[01]/.test(digits))) return { ok: false, code: "INVALID_WHATSAPP" };
  return { ok: true, value: digits };
}

/** "+1 809 555 1234" style for display (best effort; DR/NANP get the usual grouping). */
export function formatWhatsappDisplay(digits: string): string {
  if (/^1\d{10}$/.test(digits)) return `+1 ${digits.slice(1, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  return `+${digits}`;
}

/** Prefilled message (Spanish) mentioning DoctoresRD. */
export function whatsappMessage(doctorName?: string | null): string {
  const who = doctorName?.trim();
  return `Hola${who ? ` ${who}` : ""}, te escribo desde tu perfil en DoctoresRD. Quisiera hacerte una consulta.`;
}

/** https://wa.me/<digits>?text=… (null when there is no valid number). */
export function whatsappLink(digits: string | null | undefined, doctorName?: string | null): string | null {
  if (!digits || !/^\d{8,15}$/.test(digits)) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(whatsappMessage(doctorName))}`;
}
