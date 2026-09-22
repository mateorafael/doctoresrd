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
 * Best-effort client IP from Express (trust proxy may be unset in fake/dev).
 */
export function getClientIp(req: Request): string {
  const xf = req.headers["x-forwarded-for"];
  if (typeof xf === "string" && xf.trim()) {
    return normalizeIp(xf.split(",")[0] ?? "");
  }
  if (Array.isArray(xf) && xf[0]) {
    return normalizeIp(String(xf[0]).split(",")[0] ?? "");
  }
  const realIp = req.headers["x-real-ip"];
  if (typeof realIp === "string" && realIp.trim()) {
    return normalizeIp(realIp);
  }
  return normalizeIp(req.socket?.remoteAddress || req.ip || "");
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

/** Strip server-only anti-abuse fields before sending Review JSON to clients. */
export function toPublicReview<T extends Record<string, unknown>>(review: T): Omit<
  T,
  "submitterIpHash" | "submitterFingerprint"
> {
  const {
    submitterIpHash: _ip,
    submitterFingerprint: _fp,
    ...rest
  } = review as T & {
    submitterIpHash?: unknown;
    submitterFingerprint?: unknown;
  };
  return rest;
}
