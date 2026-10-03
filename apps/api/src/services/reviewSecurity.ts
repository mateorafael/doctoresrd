import { createHash } from "crypto";
import type { Request } from "express";

const IP_SALT = process.env.REVIEW_IP_SALT?.trim() || "doctoresrd-review-ip-v1";

/** Max recent login IPs kept per doctor (fake store). */
export const MAX_DOCTOR_LOGIN_IPS = 10;

/** In-memory recent login IP hashes per doctorId. */
export const doctorLoginIpHashes = new Map<string, string[]>();

export function hashClientIp(ip: string): string {
  const normalized = normalizeIp(ip);
  return createHash("sha256").update(`${IP_SALT}:${normalized}`).digest("hex");
}

export function normalizeIp(raw: string): string {
  let ip = String(raw || "").trim().toLowerCase();
  // Strip IPv6-mapped IPv4 prefix
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  return ip;
}

/**
 * Client IP as resolved by Express from the socket and X-Forwarded-For, honoring
 * the app's "trust proxy" hop count (TRUST_PROXY_HOPS, default 1: the proxy in
 * front of the API). The left-most X-Forwarded-For entry is client-controlled,
 * so it is never read directly (it would let anyone dodge per-IP rate limits).
 */
export function getClientIp(req: Request): string {
  return normalizeIp(req.ip || req.socket?.remoteAddress || "");
}

export function getOptionalFingerprint(req: Request): string | undefined {
  const raw =
    req.headers["x-client-fingerprint"] ?? req.headers["x-fingerprint"];
  if (typeof raw !== "string") return undefined;
  const v = raw.trim().slice(0, 128);
  return v || undefined;
}

export function recordDoctorLoginIp(doctorId: string, ip: string): void {
  if (!doctorId || !ip) return;
  const hash = hashClientIp(ip);
  const prev = doctorLoginIpHashes.get(doctorId) ?? [];
  const next = [hash, ...prev.filter((h) => h !== hash)].slice(
    0,
    MAX_DOCTOR_LOGIN_IPS
  );
  doctorLoginIpHashes.set(doctorId, next);
}

export function doctorHasLoginIpMatch(
  doctorId: string,
  submitterIpHash: string | undefined | null
): boolean {
  if (!submitterIpHash) return false;
  const recent = doctorLoginIpHashes.get(doctorId) ?? [];
  return recent.includes(submitterIpHash);
}

export function ipHashesMatch(
  a: string | undefined | null,
  b: string | undefined | null
): boolean {
  if (!a || !b) return false;
  return a === b;
}

/** Strip server-only fields (anti-abuse, patient account link) before sending Review JSON to clients. */
export function toPublicReview<T extends Record<string, unknown>>(review: T): Omit<
  T,
  "submitterIpHash" | "submitterFingerprint" | "patientId"
> {
  const {
    submitterIpHash: _ip,
    submitterFingerprint: _fp,
    patientId: _pid,
    ...rest
  } = review as T & {
    submitterIpHash?: unknown;
    submitterFingerprint?: unknown;
    patientId?: unknown;
  };
  return rest;
}
