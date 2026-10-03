import type { NextFunction, Request, RequestHandler, Response } from "express";
import { getClientIp, hashClientIp } from "./reviewSecurity";
/**
 * Tiny in-memory sliding-window rate limiter (single API instance on Railway).
 * Keys should be hashed (e.g. hashClientIp) so raw IPs are never kept.
 */
export class SlidingWindowRateLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    readonly limit: number,
    readonly windowMs: number,
    private now: () => number = Date.now
  ) {}

  private recent(key: string): number[] {
    const cutoff = this.now() - this.windowMs;
    const list = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list;
  }

  /** True when the key already used its quota in the current window. */
  isLimited(key: string): boolean {
    return this.recent(key).length >= this.limit;
  }

  record(key: string): void {
    const list = this.recent(key);
    list.push(this.now());
    this.hits.set(key, list);
    // Opportunistic cleanup so idle keys don't accumulate.
    if (this.hits.size > 5000) {
      for (const k of [...this.hits.keys()]) this.recent(k);
    }
  }

  /** Seconds until the oldest hit leaves the window (for Retry-After). */
  retryAfterSeconds(key: string): number {
    const list = this.recent(key);
    if (!list.length) return 0;
    return Math.max(1, Math.ceil((list[0] + this.windowMs - this.now()) / 1000));
  }

  reset(): void {
    this.hits.clear();
  }
}

/* ------------------------------------------------------------------ */
/* Request rate limits (security hardening)                            */
/* ------------------------------------------------------------------ */

/**
 * RATE_LIMIT_MULTIPLIER scales every limit below (e.g. "20" in the e2e stack,
 * where one browser on 127.0.0.1 plays every user). Default 1.
 */
export function rateLimitMultiplier(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.RATE_LIMIT_MULTIPLIER);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

const registry: SlidingWindowRateLimiter[] = [];

/** Limiter whose quota is scaled by RATE_LIMIT_MULTIPLIER at creation. */
export function createLimiter(limit: number, windowMs: number): SlidingWindowRateLimiter {
  const l = new SlidingWindowRateLimiter(Math.max(1, Math.round(limit * rateLimitMultiplier())), windowMs);
  registry.push(l);
  return l;
}

/** Test helper: clear every limiter created with createLimiter. */
export function resetAllRateLimitsForTests(): void {
  for (const l of registry) l.reset();
}

export function clientKey(req: Request): string {
  return hashClientIp(getClientIp(req));
}

export function sendRateLimited(res: Response, retryAfterSeconds: number, message?: string): void {
  res.setHeader("Retry-After", String(Math.max(1, retryAfterSeconds)));
  res.status(429).json({
    error: message ?? "Demasiados intentos seguidos. Espera un momento e intenta de nuevo.",
    code: "RATE_LIMITED",
  });
}

/**
 * Express middleware: at most `limit` requests per client IP per window.
 * Every request counts (use for writes that should be rare: sign-ups, bookings, reviews).
 */
export function rateLimitByIp(opts: { limit: number; windowMs: number; message?: string }): RequestHandler & {
  limiter: SlidingWindowRateLimiter;
} {
  const limiter = createLimiter(opts.limit, opts.windowMs);
  const mw = ((req: Request, res: Response, next: NextFunction) => {
    if (req.method === "OPTIONS") return next();
    const key = clientKey(req);
    if (limiter.isLimited(key)) {
      sendRateLimited(res, limiter.retryAfterSeconds(key), opts.message);
      return;
    }
    limiter.record(key);
    next();
  }) as RequestHandler & { limiter: SlidingWindowRateLimiter };
  mw.limiter = limiter;
  return mw;
}
