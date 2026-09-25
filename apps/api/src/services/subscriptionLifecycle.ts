/**
 * Subscription cancel / lapse lifecycle (item 6).
 *
 * A doctor who cancels keeps an *active* subscription until the end of the period
 * already paid (SubscriptionRecord.renewsAt, flagged cancelAtPeriodEnd). Once that
 * date passes the subscription lapses to "canceled", which hides the profile through
 * the existing gating (isPubliclyListed requires subscriptionStatus === "active").
 *
 * Lapse is applied lazily (before every API request, see subscriptionLapseMiddleware)
 * and by a periodic sweep, so it holds in fake mode and when a Stripe
 * customer.subscription.deleted webhook is late. In Stripe mode the webhook handlers
 * below keep the record in sync with the Stripe subscription.
 */
import type { NextFunction, Request, Response } from "express";
import { getDoctor } from "../data/fake";
import {
  findDoctorIdByStripeSubscription,
  getSubscriptionRecord,
  listSubscriptionRecords,
  logPaymentEvent,
  setSubscriptionRecord,
} from "../data/billingStore";

function parseTime(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : t;
}

function unixToIso(sec: number | null | undefined): string | null {
  if (typeof sec !== "number" || !Number.isFinite(sec) || sec <= 0) return null;
  return new Date(sec * 1000).toISOString();
}

/** True while the doctor has canceled but the paid period hasn't ended yet. */
export function isCancelPending(doctorId: string, now: Date = new Date()): boolean {
  const doc = getDoctor(doctorId);
  if (!doc || doc.subscriptionStatus !== "active") return false;
  const rec = getSubscriptionRecord(doctorId);
  if (!rec.cancelAtPeriodEnd) return false;
  const end = parseTime(rec.renewsAt);
  return end === null || end > now.getTime();
}

/** Mark the subscription ended: status canceled, profile hidden. */
function endSubscription(
  doctorId: string,
  type: string,
  payload: Record<string, unknown>,
  stripeEventId: string | null = null
): void {
  const doc = getDoctor(doctorId);
  if (!doc) return;
  const rec = getSubscriptionRecord(doctorId);
  doc.subscriptionStatus = "canceled";
  setSubscriptionRecord(doctorId, {
    cancelAtPeriodEnd: false,
    renewsAt: null,
    stripeSubscriptionId: null,
    endedStripeSubscriptionId:
      rec.stripeSubscriptionId ?? rec.endedStripeSubscriptionId ?? null,
  });
  logPaymentEvent({
    doctorId,
    type,
    stripeEventId,
    payload: { subscriptionStatus: "canceled", ...payload },
  });
}

/**
 * Lapse every cancel-pending subscription whose paid period has ended.
 * Pass doctorId to only check that doctor. Returns the doctor ids that lapsed.
 */
export function lapseEndedSubscriptions(
  now: Date = new Date(),
  doctorId?: string
): string[] {
  const entries = doctorId
    ? [[doctorId, getSubscriptionRecord(doctorId)] as const]
    : listSubscriptionRecords();
  const lapsed: string[] = [];
  for (const [id, rec] of entries) {
    if (!rec.cancelAtPeriodEnd) continue;
    const end = parseTime(rec.renewsAt);
    if (end === null || end > now.getTime()) continue;
    const doc = getDoctor(id);
    if (!doc || doc.subscriptionStatus !== "active") continue;
    endSubscription(id, "subscription.lapsed", { endedAt: rec.renewsAt ?? null });
    lapsed.push(id);
  }
  return lapsed;
}

/** Express middleware: apply lapses before handling any request. Cheap (in-memory). */
export function subscriptionLapseMiddleware(
  _req: Request,
  _res: Response,
  next: NextFunction
): void {
  try {
    lapseEndedSubscriptions();
  } catch (err) {
    console.warn(
      "[billing] lapse sweep failed:",
      err instanceof Error ? err.message : String(err)
    );
  }
  next();
}

/** Minimal shape of a Stripe Subscription object in customer.subscription.* events. */
export type StripeSubscriptionLike = {
  id?: string;
  status?: string;
  cancel_at_period_end?: boolean | null;
  cancel_at?: number | null;
  current_period_end?: number | null;
  items?: { data?: Array<{ current_period_end?: number | null }> } | null;
  metadata?: Record<string, string> | null;
};

/** Stripe subscription status → DoctoresRD subscriptionStatus (null = leave as is). */
export function mapStripeSubscriptionStatus(
  status: string | null | undefined
): "active" | "past_due" | "canceled" | null {
  switch (status) {
    case "active":
    case "trialing":
      return "active";
    case "past_due":
    case "unpaid":
      return "past_due";
    case "canceled":
    case "incomplete_expired":
      return "canceled";
    default:
      // incomplete (first payment pending), paused, unknown: don't change.
      return null;
  }
}

type ResolvedSubscription =
  | { ok: true; doctorId: string; subscriptionId: string }
  | { ok: false; reason: string; doctorId: string | null; subscriptionId: string | null };

function resolveSubscription(sub: StripeSubscriptionLike): ResolvedSubscription {
  const subscriptionId = sub.id ?? null;
  if (!subscriptionId) return { ok: false, reason: "missing_id", doctorId: null, subscriptionId };
  const doctorId =
    findDoctorIdByStripeSubscription(subscriptionId) ?? sub.metadata?.doctorId ?? null;
  if (!doctorId || !getDoctor(doctorId)) {
    return { ok: false, reason: "doctor_not_found", doctorId, subscriptionId };
  }
  const rec = getSubscriptionRecord(doctorId);
  if (rec.endedStripeSubscriptionId === subscriptionId) {
    return { ok: false, reason: "subscription_already_ended", doctorId, subscriptionId };
  }
  if (rec.stripeSubscriptionId !== subscriptionId) {
    // An extra (duplicate) subscription, or one we never recorded as paid:
    // never let it change the doctor's kept subscription.
    return { ok: false, reason: "other_subscription", doctorId, subscriptionId };
  }
  return { ok: true, doctorId, subscriptionId };
}

/** Out-of-order delivery: skip events older than the last one applied. */
function isStale(doctorId: string, eventCreated: number | null | undefined): boolean {
  if (typeof eventCreated !== "number") return false;
  const last = getSubscriptionRecord(doctorId).lastSubscriptionEventAt;
  return typeof last === "number" && eventCreated < last;
}

export type SubscriptionEventResult = { applied: boolean; reason?: string };

/**
 * customer.subscription.updated: sync status, cancel-at-period-end and period end.
 * Covers cancel/reactivate done from our API, the Stripe Dashboard or the portal.
 */
export function applyStripeSubscriptionUpdated(
  sub: StripeSubscriptionLike,
  opts: { eventId?: string | null; eventCreated?: number | null } = {}
): SubscriptionEventResult {
  const resolved = resolveSubscription(sub);
  if (!resolved.ok) {
    logPaymentEvent({
      doctorId: resolved.doctorId,
      type: `customer.subscription.updated.${resolved.reason}`,
      stripeEventId: opts.eventId ?? null,
      payload: { subscriptionId: resolved.subscriptionId },
    });
    return { applied: false, reason: resolved.reason };
  }
  const { doctorId, subscriptionId } = resolved;
  if (isStale(doctorId, opts.eventCreated)) {
    logPaymentEvent({
      doctorId,
      type: "customer.subscription.updated.stale_ignored",
      stripeEventId: opts.eventId ?? null,
      payload: { subscriptionId },
    });
    return { applied: false, reason: "stale" };
  }

  const mapped = mapStripeSubscriptionStatus(sub.status);
  if (mapped === "canceled") {
    endSubscription(doctorId, "customer.subscription.updated", { subscriptionId, stripeStatus: sub.status }, opts.eventId ?? null);
    setSubscriptionRecord(doctorId, { lastSubscriptionEventAt: opts.eventCreated ?? null });
    return { applied: true };
  }

  const doc = getDoctor(doctorId)!;
  const existing = getSubscriptionRecord(doctorId);
  const periodEnd = unixToIso(
    sub.items?.data?.[0]?.current_period_end ?? sub.current_period_end ?? null
  );
  const cancelAt = unixToIso(sub.cancel_at ?? null);
  const cancelPending = sub.cancel_at_period_end === true || cancelAt !== null;
  // cancel_at (Dashboard "cancel on date") wins over the period end when set.
  const renewsAt = (cancelPending ? cancelAt : null) ?? periodEnd ?? existing.renewsAt ?? null;

  if (mapped) doc.subscriptionStatus = mapped;
  if (mapped === "active") doc.active = true;
  setSubscriptionRecord(doctorId, {
    cancelAtPeriodEnd: cancelPending,
    renewsAt,
    cancelRequestedAt: cancelPending ? existing.cancelRequestedAt ?? new Date().toISOString() : null,
    lastSubscriptionEventAt: opts.eventCreated ?? existing.lastSubscriptionEventAt ?? null,
  });
  logPaymentEvent({
    doctorId,
    type: "customer.subscription.updated",
    stripeEventId: opts.eventId ?? null,
    payload: {
      subscriptionId,
      stripeStatus: sub.status ?? null,
      subscriptionStatus: doc.subscriptionStatus,
      cancelAtPeriodEnd: cancelPending,
      renewsAt,
    },
  });
  return { applied: true };
}

/** customer.subscription.deleted: the subscription has ended; hide the profile. */
export function applyStripeSubscriptionDeleted(
  sub: StripeSubscriptionLike,
  opts: { eventId?: string | null; eventCreated?: number | null } = {}
): SubscriptionEventResult {
  const resolved = resolveSubscription(sub);
  if (!resolved.ok) {
    logPaymentEvent({
      doctorId: resolved.doctorId,
      type: `customer.subscription.deleted.${resolved.reason}`,
      stripeEventId: opts.eventId ?? null,
      payload: { subscriptionId: resolved.subscriptionId },
    });
    return { applied: false, reason: resolved.reason };
  }
  endSubscription(
    resolved.doctorId,
    "customer.subscription.deleted",
    { subscriptionId: resolved.subscriptionId },
    opts.eventId ?? null
  );
  setSubscriptionRecord(resolved.doctorId, {
    lastSubscriptionEventAt: opts.eventCreated ?? null,
  });
  return { applied: true };
}
