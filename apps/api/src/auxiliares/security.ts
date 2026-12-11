/**
 * Session policy for staff (Auxiliares) logins: idle and absolute timeouts.
 */
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { createLimiter, sendRateLimited, type SlidingWindowRateLimiter } from "../services/rateLimit";

/**
 * Per-account rate limiting (B1). Reuses the existing sliding-window limiter (and
 * its Postgres backing when named). `key(req)` returns the account key (e.g.
 * "doctor:<id>" or a normalized email for login attempts); null = not limited here.
 */
export function rateLimitByAccount(opts: {
  limit: number;
  windowMs: number;
  name: string;
  key: (req: Request) => string | null;
  message?: string;
}): RequestHandler & { limiter: SlidingWindowRateLimiter } {
  const limiter = createLimiter(opts.limit, opts.windowMs, opts.name);
  const mw = ((req: Request, res: Response, next: NextFunction) => {
    const k = opts.key(req);
    if (!k) return next();
    if (limiter.isLimited(k)) {
      sendRateLimited(res, limiter.retryAfterSeconds(k), opts.message);
      return;
    }
    limiter.record(k);
    next();
  }) as RequestHandler & { limiter: SlidingWindowRateLimiter };
  mw.limiter = limiter;
  return mw;
}

/**
 * Session policy for staff sessions (decision 1: session table only for staff, B2).
 * Inactivity 30 min and absolute 12 h by default (AUX_SESSION_IDLE_MINUTES,
 * AUX_SESSION_ABSOLUTE_HOURS). Existing doctor/facility/patient sessions unchanged.
 */
export function staffSessionPolicy(env: NodeJS.ProcessEnv = process.env): { idleMs: number; absoluteMs: number } {
  const num = (v: string | undefined, d: number, min: number, max: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= min && n <= max ? n : d;
  };
  return {
    idleMs: num(env.AUX_SESSION_IDLE_MINUTES, 30, 5, 24 * 60) * 60_000,
    absoluteMs: num(env.AUX_SESSION_ABSOLUTE_HOURS, 12, 1, 72) * 3_600_000,
  };
}

/** True when a staff session passed its idle or absolute timeout. */
export function sessionExpired(
  s: { createdAt: Date | string; lastSeenAt: Date | string },
  now: Date = new Date(),
  policy = staffSessionPolicy()
): false | "idle" | "absolute" {
  const t = now.getTime();
  if (t - new Date(s.createdAt).getTime() >= policy.absoluteMs) return "absolute";
  if (t - new Date(s.lastSeenAt).getTime() >= policy.idleMs) return "idle";
  return false;
}
