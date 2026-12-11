/**
 * Sliding-window rate limits, persisted so they survive restarts of the API host.
 */
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { getClientIp, hashClientIp } from "./reviewSecurity";
/**
 * Sliding-window rate limiter. Decisions are made synchronously from an in-memory
 * window; named limiters are also backed by Postgres (table rate_limit_hits, DB mode
 * only, see startRateLimitPersistence) so quotas survive restarts/redeploys and are
 * shared between API instances. Keys should be hashed (e.g. hashClientIp) so raw IPs
 * are never kept.
 */
export class SlidingWindowRateLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    readonly limit: number,
    readonly windowMs: number,
    private now: () => number = Date.now,
    /** Stable name; when set (and persistence is on) hits are stored in Postgres. */
    readonly name?: string
  ) {
    if (name) {
      // Idempotent: Workers can build the app again inside a warm isolate (new Durable Object
      // instance). The newest limiter replaces the old one so persisted hits are absorbed by it.
      named.set(name, this);
    }
  }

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
    const at = this.now();
    list.push(at);
    this.hits.set(key, list);
    if (this.name && persistence) persistence.enqueue(this.name, key, at);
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

  /** Merge a hit recorded elsewhere (another instance / before a restart). */
  absorb(key: string, at: number): void {
    if (at <= this.now() - this.windowMs) return;
    const list = this.hits.get(key) ?? [];
    list.push(at);
    list.sort((a, b) => a - b);
    this.hits.set(key, list);
  }

  reset(): void {
    this.hits.clear();
  }
}

/* ------------------------------------------------------------------ */
/* Postgres backing (DB mode)                                          */
/* ------------------------------------------------------------------ */

const named = new Map<string, SlidingWindowRateLimiter>();

/** Stored hit. */
export type RateLimitHitRow = { id?: bigint | number; limiter: string; key: string; at: Date; instance: string };

/** Minimal shape of prisma.rateLimitHit used here (keeps tests free of a generated client). */
export type RateLimitHitDelegate = {
  createMany(args: { data: RateLimitHitRow[] }): Promise<unknown>;
  findMany(args: Record<string, unknown>): Promise<Array<RateLimitHitRow & { id: bigint | number }>>;
  deleteMany(args: Record<string, unknown>): Promise<{ count: number }>;
};

/** Oldest hit any limiter can still need (longest window is 24 h). */
export const RATE_LIMIT_RETENTION_MS = 25 * 60 * 60 * 1000;

/** Writes and loads hits from Postgres. */
export class RateLimitPersistence {
  readonly instance = `${process.pid}-${Math.random().toString(36).slice(2, 10)}`;
  private pending: RateLimitHitRow[] = [];
  private lastSync = 0;
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly table: RateLimitHitDelegate,
    private readonly now: () => number = Date.now,
    private readonly onError: (err: unknown) => void = () => {}
  ) {}

  enqueue(limiter: string, key: string, at: number): void {
    this.pending.push({ limiter, key, at: new Date(at), instance: this.instance });
    if (this.pending.length > 10_000) this.pending.splice(0, this.pending.length - 10_000);
  }

  async flush(): Promise<number> {
    if (!this.pending.length) return 0;
    const batch = this.pending.splice(0, this.pending.length);
    try {
      await this.table.createMany({ data: batch });
      return batch.length;
    } catch (err) {
      this.pending.unshift(...batch.slice(-5000));
      this.onError(err);
      return 0;
    }
  }

  /**
   * Pull hits written by other instances (or by this API before a restart) since the
   * last sync and merge them into the in-memory windows.
   */
  async sync(): Promise<number> {
    const nowMs = this.now();
    const since = this.lastSync ? this.lastSync - 5000 : nowMs - RATE_LIMIT_RETENTION_MS;
    try {
      const rows = await this.table.findMany({
        where: { at: { gt: new Date(since) }, instance: { not: this.instance } },
        select: { id: true, limiter: true, key: true, at: true, instance: true },
        orderBy: { at: "asc" },
      });
      const fresh = rows.filter((r) => !this.seen(r));
      for (const r of fresh) named.get(r.limiter)?.absorb(r.key, r.at.getTime());
      this.lastSync = nowMs;
      return fresh.length;
    } catch (err) {
      this.onError(err);
      return 0;
    }
  }

  /** Overlapping sync windows: skip rows already merged. */
  private seenRows = new Map<string, number>();
  private seen(r: RateLimitHitRow & { id: bigint | number }): boolean {
    const id = String(r.id);
    if (this.seenRows.has(id)) return true;
    this.seenRows.set(id, r.at.getTime());
    const cutoff = this.now() - 60_000;
    if (this.seenRows.size > 20_000) for (const [k, t] of this.seenRows) if (t < cutoff) this.seenRows.delete(k);
    return false;
  }

  /** Delete hits older than every window. */
  async cleanup(): Promise<number> {
    try {
      const r = await this.table.deleteMany({ where: { at: { lt: new Date(this.now() - RATE_LIMIT_RETENTION_MS) } } });
      return r.count;
    } catch (err) {
      this.onError(err);
      return 0;
    }
  }

  /**
   * Cloudflare Workers: no timers at all (a pending interval keeps a Durable Object awake
   * 24/7). Call tick() after requests instead: it writes pending hits right away (so a hit
   * is stored before the object can sleep) and prunes old rows at most hourly.
   */
  private lastCleanup = 0;
  async tick(): Promise<void> {
    await this.flush();
    const now = this.now();
    if (now - this.lastCleanup >= 60 * 60_000) {
      this.lastCleanup = now;
      await this.cleanup();
    }
  }

  start(): void {
    this.timers.push(setInterval(() => void this.flush(), 2_000).unref());
    this.timers.push(setInterval(() => void this.sync(), 15_000).unref());
    this.timers.push(setInterval(() => void this.cleanup(), 60 * 60_000).unref());
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }
}

let persistence: RateLimitPersistence | null = null;

/** Sets the persistence (tests, startup). */
export function setRateLimitPersistence(next: RateLimitPersistence | null): void {
  persistence?.stop();
  persistence = next;
}

/**
 * DB mode: load recent hits (quotas survive a redeploy), then keep writing / syncing /
 * pruning in the background. Failures only log; limits keep working in memory.
 */
export async function startRateLimitPersistence(
  table: RateLimitHitDelegate,
  onError?: (err: unknown) => void,
  /** timers:false (Workers) = no intervals; the host calls rateLimitTick() after requests. */
  opts: { timers?: boolean } = {}
): Promise<RateLimitPersistence> {
  const p = new RateLimitPersistence(table, Date.now, onError);
  setRateLimitPersistence(p);
  await p.sync();
  await p.cleanup();
  if (opts.timers === false) p["lastCleanup"] = Date.now();
  else p.start();
  return p;
}

/** Workers: flush pending hits / prune (no-op when persistence is off). Never throws. */
export function rateLimitTick(): Promise<void> {
  return persistence ? persistence.tick().catch(() => {}) : Promise.resolve();
}

/* ------------------------------------------------------------------ */
/* Request rate limits (security hardening)                            */
/* ------------------------------------------------------------------ */

/**
 * RATE_LIMIT_MULTIPLIER scales every limit below (e.g. "20" in the e2e stack,
 * where one browser on 127.0.0.1 plays every user). Default 1.
 */
function rateLimitMultiplier(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.RATE_LIMIT_MULTIPLIER);
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

const registry: SlidingWindowRateLimiter[] = [];

/** Limiter whose quota is scaled by RATE_LIMIT_MULTIPLIER at creation. */
export function createLimiter(limit: number, windowMs: number, name?: string): SlidingWindowRateLimiter {
  const l = new SlidingWindowRateLimiter(Math.max(1, Math.round(limit * rateLimitMultiplier())), windowMs, Date.now, name);
  registry.push(l);
  return l;
}

/** Test helper: clear every limiter created with createLimiter. */
export function resetAllRateLimitsForTests(): void {
  for (const l of registry) l.reset();
}

/** Rate-limit key of a request (client IP). */
export function clientKey(req: Request): string {
  return hashClientIp(getClientIp(req));
}

/** 429 with Retry-After. */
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
export function rateLimitByIp(opts: { limit: number; windowMs: number; message?: string; name?: string }): RequestHandler & {
  limiter: SlidingWindowRateLimiter;
} {
  const limiter = createLimiter(opts.limit, opts.windowMs, opts.name);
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
