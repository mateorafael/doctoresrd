/**
 * Payment grace for the DoctoresRD plan (item 20).
 *
 * When a renewal payment fails (Stripe invoice.payment_failed / subscription
 * past_due), the profile stays public until `graceUntil`; after that it is inactive
 * (hidden from search, public profile and booking) until the payment succeeds.
 *
 * Standalone (no imports) so data/fake.ts can read it without an import cycle.
 */
const graceUntilByDoctor = new Map<string, string>();

/** End of a doctor's payment grace period (ISO), if any. */
export function getPaymentGraceUntil(doctorId: string): string | null {
  return graceUntilByDoctor.get(doctorId) ?? null;
}

/** Sets or clears a doctor's payment grace period. */
export function setPaymentGraceUntil(doctorId: string, iso: string | null): void {
  if (iso) graceUntilByDoctor.set(doctorId, iso);
  else graceUntilByDoctor.delete(doctorId);
}

/** True while a failed payment is still inside its grace period (profile stays visible). */
export function isInPaymentGrace(doctorId: string, now: Date = new Date()): boolean {
  const iso = graceUntilByDoctor.get(doctorId);
  if (!iso) return false;
  const t = new Date(iso).getTime();
  return !Number.isNaN(t) && t > now.getTime();
}

/** Persistence hook: every doctor currently in (or with a stored) payment grace. */
export function listPaymentGrace(): Array<[string, string]> {
  return [...graceUntilByDoctor.entries()];
}

/** Test helper. */
export function resetPaymentGraceForTests(): void {
  graceUntilByDoctor.clear();
}
