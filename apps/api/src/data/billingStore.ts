/**
 * In-memory billing / PaymentEvent store (Step 12).
 * Mirrors Prisma PaymentEvent + Doctor.boostEnabled / subscription flags for later.
 *
 * Billing-private per-doctor data (Stripe subscription id, next renewal date) lives
 * here rather than on the DoctorProfile object, because public doctor endpoints
 * serialize the whole profile.
 */
import { nextId } from "./fake";

export type PaymentEventRecord = {
  id: string;
  doctorId: string | null;
  stripeEventId: string | null;
  type: string;
  payload: unknown;
  createdAt: string;
};

/** In-memory PaymentEvent log (Prisma PaymentEvent later). */
export const paymentEvents: PaymentEventRecord[] = [];

export function logPaymentEvent(input: {
  doctorId?: string | null;
  stripeEventId?: string | null;
  type: string;
  payload?: unknown;
}): PaymentEventRecord {
  const row: PaymentEventRecord = {
    id: nextId("pay"),
    doctorId: input.doctorId ?? null,
    stripeEventId: input.stripeEventId ?? null,
    type: input.type,
    payload: input.payload ?? null,
    createdAt: new Date().toISOString(),
  };
  paymentEvents.push(row);
  console.log("[billing] PaymentEvent", JSON.stringify(row));
  return row;
}

export type SubscriptionRecord = {
  /** Stripe subscription id (sub_…) when paid through Stripe. */
  stripeSubscriptionId?: string | null;
  /** ISO timestamp of the next renewal / end of the current period, when known. */
  renewsAt?: string | null;
};

const subscriptionRecords = new Map<string, SubscriptionRecord>();

export function getSubscriptionRecord(doctorId: string): SubscriptionRecord {
  return subscriptionRecords.get(doctorId) ?? {};
}

export function setSubscriptionRecord(
  doctorId: string,
  patch: SubscriptionRecord
): SubscriptionRecord {
  const next = { ...getSubscriptionRecord(doctorId), ...patch };
  subscriptionRecords.set(doctorId, next);
  return next;
}

export function findDoctorIdByStripeSubscription(
  stripeSubscriptionId: string
): string | null {
  for (const [doctorId, rec] of subscriptionRecords) {
    if (rec.stripeSubscriptionId === stripeSubscriptionId) return doctorId;
  }
  return null;
}

/**
 * Stripe webhook idempotency: event ids and checkout session ids already applied.
 * (Prisma: PaymentEvent.stripeEventId is @unique.)
 */
const processedStripeKeys = new Set<string>();

export function hasProcessedStripeKey(key: string): boolean {
  return processedStripeKeys.has(key);
}

export function markStripeKeyProcessed(key: string): void {
  processedStripeKeys.add(key);
}

/** Test helper. */
export function resetBillingStoreForTests(): void {
  subscriptionRecords.clear();
  processedStripeKeys.clear();
}
