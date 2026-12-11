/**
 * Simple in-memory retry helper (no queue).
 * Used once around generateSlots so a transient failure can be retried.
 *
 * Usage:
 *   await withRetry(() => generateSlotsForDoctor(...), { retries: 1, delayMs: 50 });
 */
type RetryOptions = {
  /** Extra attempts after the first call (default 1 → try twice total). */
  retries?: number;
  /** Delay between attempts in ms (default 0). */
  delayMs?: number;
  /** Optional predicate — retry only when this returns true (default: always). */
  shouldRetry?: (err: unknown) => boolean;
};

/** Waits ms. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Retries with exponential backoff. */
export async function withRetry<T>(
  fn: () => T | Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const retries = options.retries ?? 1;
  const delayMs = options.delayMs ?? 0;
  const shouldRetry = options.shouldRetry ?? (() => true);

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt >= retries || !shouldRetry(err)) break;
      if (delayMs > 0) await sleep(delayMs);
    }
  }
  throw lastError;
}
