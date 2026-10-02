/**
 * In-memory billing / PaymentEvent store (Step 12).
 * Mirrors Prisma PaymentEvent + Doctor.boostEnabled / subscription flags for later.
 *
 * Billing-private per-doctor data (Stripe subscription id, next renewal date) lives
 * here rather than on the DoctorProfile object, because public doctor endpoints
 * serialize the whole profile.
 */
import type { PlanInterval } from "@doctoresrd/shared";
import { doctors, nextId } from "./fake";
import { resetPaymentGraceForTests } from "./planGrace";
import { moduleLogger } from "../observability/logger";
import { recordPaymentEvent } from "../observability/paymentEvents";

const log = moduleLogger("billing");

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
  log.info({ paymentEvent: { id: row.id, type: row.type, doctorId: row.doctorId, stripeEventId: row.stripeEventId } }, `PaymentEvent ${row.type}`);
  recordPaymentEvent(input);
  return row;
}

export type SubscriptionRecord = {
  /** Stripe subscription id (sub_…) when paid through Stripe. */
  stripeSubscriptionId?: string | null;
  /** ISO timestamp of the next renewal / end of the current period, when known. */
  renewsAt?: string | null;
  /**
   * Doctor asked to cancel (item 6): no more charges, the subscription stays active
   * until renewsAt (end of the period already paid) and then lapses to "canceled".
   * Stripe: subscription.cancel_at_period_end.
   */
  cancelAtPeriodEnd?: boolean;
  /** ISO timestamp of the cancel request (for support/audit). */
  cancelRequestedAt?: string | null;
  /** A Stripe subscription that has ended; late events for it are ignored. */
  endedStripeSubscriptionId?: string | null;
  /** `created` (unix seconds) of the last customer.subscription.* event applied. */
  lastSubscriptionEventAt?: number | null;
  /** DoctoresRD plan billing interval (item 20): RD$500/month or RD$5,400/year. */
  plan?: PlanInterval | null;
  /** ISO timestamp of the last failed renewal payment (Stripe invoice.payment_failed). */
  paymentFailedAt?: string | null;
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

export function deleteSubscriptionRecord(doctorId: string): void {
  subscriptionRecords.delete(doctorId);
}

export function listSubscriptionRecords(): Array<[string, SubscriptionRecord]> {
  return [...subscriptionRecords.entries()];
}

export function findDoctorIdByStripeSubscription(
  stripeSubscriptionId: string
): string | null {
  for (const [doctorId, rec] of subscriptionRecords) {
    if (rec.stripeSubscriptionId === stripeSubscriptionId) return doctorId;
  }
  for (const [doctorId, rec] of subscriptionRecords) {
    if (rec.endedStripeSubscriptionId === stripeSubscriptionId) return doctorId;
  }
  return null;
}

/**
 * Stripe webhook idempotency: event ids and checkout session ids already applied.
 * (Prisma: PaymentEvent.stripeEventId is @unique.)
 */
const processedStripeKeys = new Set<string>();

export function listProcessedStripeKeys(): string[] {
  return [...processedStripeKeys];
}

/** Persistence hook (DB mode): replace billing state with what Postgres has. */
export function replaceBillingState(input: {
  subscriptions: Array<[string, SubscriptionRecord]>;
  processedKeys: string[];
  events: PaymentEventRecord[];
}): void {
  subscriptionRecords.clear();
  for (const [doctorId, rec] of input.subscriptions) subscriptionRecords.set(doctorId, rec);
  processedStripeKeys.clear();
  for (const k of input.processedKeys) processedStripeKeys.add(k);
  paymentEvents.splice(0, paymentEvents.length, ...input.events);
}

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
  resetPaymentGraceForTests();
}

/**
 * Fake data (item 20): demo doctors with an active plan get a plan record so the
 * Doctor Area and admin show the plan and renewal date. Dra. María Fernández (the
 * demo login) is on the yearly plan; the other active doctors are monthly.
 */
export function seedFakePlanRecords(now: Date = new Date()): void {
  for (const d of doctors) {
    if (d.subscriptionStatus !== "active" || subscriptionRecords.has(d.id)) continue;
    const plan: PlanInterval = d.id === "doc-1" ? "yearly" : "monthly";
    const renews = new Date(now.getTime());
    if (plan === "yearly") renews.setUTCFullYear(renews.getUTCFullYear() + 1);
    else renews.setUTCMonth(renews.getUTCMonth() + 1);
    subscriptionRecords.set(d.id, { plan, renewsAt: renews.toISOString() });
  }
}

seedFakePlanRecords();
