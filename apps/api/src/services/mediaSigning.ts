/**
 * Short-lived signed URLs for private images (patient / dependent photos).
 *
 * Patient photos are only handed out inside responses the viewer is already allowed to
 * see (own profile, guardian, logged cédula lookup, record view…). Those responses carry
 * `/media/<id>?exp=<unix s>&sig=<hmac>`; GET /media/:id serves a patient image only with a
 * valid, unexpired signature. Doctor / facility photos stay public and unsigned.
 *
 * `exp` is rounded to the hour (valid 1–2 h) so the same URL is reused for an hour and
 * the browser cache keeps working.
 */
import { createHmac, timingSafeEqual } from "crypto";
import { DEV_JWT_SECRET } from "../config/security";

/** Signed URLs are stable within one-hour buckets (cache friendly). */
export const MEDIA_URL_BUCKET_MS = 60 * 60 * 1000;

/** Signing secret. */
function secret(): string {
  return process.env.MEDIA_URL_SECRET?.trim() || process.env.JWT_SECRET?.trim() || DEV_JWT_SECRET;
}

/** HMAC of id and expiry. */
function hmac(id: string, exp: number): string {
  return createHmac("sha256", secret()).update(`media:${id}:${exp}`).digest("base64url").slice(0, 32);
}

const MEDIA_PATH = /\/media\/([A-Za-z0-9._-]+)$/;

/** Adds exp/sig to a `/media/<id>` URL; any other value is returned unchanged. */
export function signMediaUrl(url: string | null, now?: number): string | null;
/** Adds an expiring signature to a private media URL. */
export function signMediaUrl(url: string | null | undefined, now?: number): string | null | undefined;
export function signMediaUrl(url: string | null | undefined, now: number = Date.now()): string | null | undefined {
  if (!url) return url;
  const base = url.split("?")[0]!;
  const m = MEDIA_PATH.exec(base);
  if (!m) return url;
  const exp = Math.floor((Math.floor(now / MEDIA_URL_BUCKET_MS) + 2) * MEDIA_URL_BUCKET_MS / 1000);
  return `${base}?exp=${exp}&sig=${hmac(m[1]!, exp)}`;
}

/** Seconds left on a valid signature, or 0 when missing / wrong / expired. */
export function verifyMediaSignature(id: string, exp: unknown, sig: unknown, now: number = Date.now()): number {
  if (typeof exp !== "string" || typeof sig !== "string" || !/^\d{1,12}$/.test(exp)) return 0;
  const e = Number(exp);
  const left = e - Math.floor(now / 1000);
  if (left <= 0 || left > (2 * MEDIA_URL_BUCKET_MS) / 1000 + 60) return 0;
  const want = Buffer.from(hmac(id, e));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? left : 0;
}
