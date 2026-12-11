/**
 * Records `boost.expired` in the Registro once per boost when its 3 days end.
 * Read-only: visibility already stops at boostExpiresAt (isBoostActive).
 */
import { doctors } from "../data/fake";
import { recordEvent } from "../observability/events";

const PROCESS_START = Date.now();
const recorded = new Set<string>();

/** Ends boosts past their expiry; returns the doctor ids. */
export function expireEndedBoosts(now: Date = new Date(), since: number = PROCESS_START - 2 * 60_000): string[] {
  const expired: string[] = [];
  for (const d of doctors) {
    if (!d.isBoosted || !d.boostExpiresAt) continue;
    const exp = Date.parse(d.boostExpiresAt);
    if (!Number.isFinite(exp) || exp > now.getTime() || exp < since) continue;
    const key = `${d.id}:${d.boostExpiresAt}`;
    if (recorded.has(key)) continue;
    recorded.add(key);
    expired.push(d.id);
    recordEvent({
      type: "boost.expired",
      summary: `Terminó el impulso de ${d.name}`,
      doctorId: d.id,
      requestId: null,
      actorId: null,
      actorRole: null,
      details: { boostExpiresAt: d.boostExpiresAt },
    });
  }
  return expired;
}

/** Test hook: resets the expiry state. */
export function resetBoostExpiryForTests(): void {
  recorded.clear();
}
