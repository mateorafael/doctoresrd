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
