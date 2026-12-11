/** Split out of billing.ts (pure refactor, no behavior change). Cancel / reactivate a Stripe subscription. */
import Stripe from "stripe";
import { getSubscriptionRecord, logPaymentEvent, setSubscriptionRecord } from "../data/billingStore";
import { assertNoConflict, BillingConflictError, cancelSubscriptionConflict, reactivateSubscriptionConflict } from "./billingGuards";
import { lapseEndedSubscriptions } from "./subscriptionLifecycle";
import { addOneMonth, getBillingMode, getDoctorBillingStatus, getStripe, requireDoctor, type BillingMode, type BillingStatus } from "./billing";
import { unixToIso } from "./billingWebhooks";

type SubscriptionChangeResult = {
  mode: BillingMode;
  status: BillingStatus;
  message: string;
};

/** Period end of a Stripe subscription (item-level or legacy field). */
function stripeSubscriptionPeriodEnd(sub: {
  current_period_end?: number | null;
  cancel_at?: number | null;
  items?: { data?: Array<{ current_period_end?: number | null }> };
}): string | null {
  return unixToIso(sub.items?.data?.[0]?.current_period_end ?? sub.current_period_end ?? null);
}

/** Stripe mode: the kept subscription id, or a 409 when there is none to change. */
function requireStripeSubscription(doctorId: string): { stripe: Stripe; subscriptionId: string } {
  const stripe = getStripe();
  if (!stripe) {
    throw Object.assign(new Error("Stripe is not configured (STRIPE_SECRET_KEY)"), {
      code: "STRIPE_NOT_CONFIGURED",
    });
  }
  const subscriptionId = getSubscriptionRecord(doctorId).stripeSubscriptionId;
  if (!subscriptionId) {
    throw new BillingConflictError({
      code: "NO_STRIPE_SUBSCRIPTION",
      message:
        "No encontramos tu suscripción en Stripe; contáctanos. / We couldn't find your Stripe subscription; contact us.",
      details: { subscriptionStatus: "active" },
    });
  }
  return { stripe, subscriptionId };
}

/** User-facing error from a Stripe error. */
export function stripeError(err: unknown): Error {
  return Object.assign(
    new Error(`Stripe error: ${err instanceof Error ? err.message : String(err)}`),
    { code: "STRIPE_ERROR" }
  );
}

/**
 * Doctor cancels (item 6): no more charges; stays active and public until the end of
 * the period already paid, then lapses (see subscriptionLifecycle).
 * Stripe: cancel_at_period_end = true. Fake: flag the record; the period end is the
 * known renewal date, or same day next month when unknown (fake billing cycle).
 * 409 SUBSCRIPTION_NOT_ACTIVE / SUBSCRIPTION_ALREADY_CANCELED.
 */
export async function cancelSubscription(
  doctorId: string,
  now: Date = new Date()
): Promise<SubscriptionChangeResult> {
  const doc = requireDoctor(doctorId);
  lapseEndedSubscriptions(now, doctorId);
  const rec = getSubscriptionRecord(doctorId);
  assertNoConflict(cancelSubscriptionConflict(doc, rec));
  const mode = getBillingMode();

  if (mode === "fake") {
    const known = rec.renewsAt && new Date(rec.renewsAt).getTime() > now.getTime();
    const endsAt = known ? rec.renewsAt! : addOneMonth(now).toISOString();
    setSubscriptionRecord(doctorId, {
      cancelAtPeriodEnd: true,
      renewsAt: endsAt,
      cancelRequestedAt: now.toISOString(),
    });
    logPaymentEvent({
      doctorId,
      type: "fake.subscription.cancel",
      payload: { subscriptionStatus: "active", cancelAtPeriodEnd: true, endsAt },
    });
    return {
      mode,
      status: getDoctorBillingStatus(doctorId, now)!,
      message: "Subscription canceled at period end (fake mode)",
    };
  }

  const { stripe, subscriptionId } = requireStripeSubscription(doctorId);
  let updated: Awaited<ReturnType<Stripe["subscriptions"]["update"]>>;
  try {
    updated = await stripe.subscriptions.update(subscriptionId, {
      cancel_at_period_end: true,
    });
  } catch (err) {
    throw stripeError(err);
  }
  const periodEnd = stripeSubscriptionPeriodEnd(
    updated as unknown as Parameters<typeof stripeSubscriptionPeriodEnd>[0]
  );
  const endsAt = unixToIso(updated.cancel_at ?? null) ?? periodEnd ?? rec.renewsAt ?? null;
  setSubscriptionRecord(doctorId, {
    cancelAtPeriodEnd: true,
    renewsAt: endsAt,
    cancelRequestedAt: now.toISOString(),
  });
  logPaymentEvent({
    doctorId,
    type: "stripe.subscription.cancel",
    payload: { subscriptionId, cancelAtPeriodEnd: true, endsAt },
  });
  return {
    mode,
    status: getDoctorBillingStatus(doctorId, now)!,
    message: "Subscription will cancel at period end",
  };
}

/**
 * Undo a cancel before the paid period ends: renews normally again.
 * Stripe: cancel_at_period_end = false.
 * 409 SUBSCRIPTION_NOT_ACTIVE (already lapsed: subscribe again) / SUBSCRIPTION_NOT_CANCELED.
 */
export async function reactivateSubscription(
  doctorId: string,
  now: Date = new Date()
): Promise<SubscriptionChangeResult> {
  const doc = requireDoctor(doctorId);
  lapseEndedSubscriptions(now, doctorId);
  const rec = getSubscriptionRecord(doctorId);
  assertNoConflict(reactivateSubscriptionConflict(doc, rec));
  const mode = getBillingMode();

  if (mode === "fake") {
    setSubscriptionRecord(doctorId, { cancelAtPeriodEnd: false, cancelRequestedAt: null });
    logPaymentEvent({
      doctorId,
      type: "fake.subscription.reactivate",
      payload: { subscriptionStatus: "active", renewsAt: rec.renewsAt ?? null },
    });
    return {
      mode,
      status: getDoctorBillingStatus(doctorId, now)!,
      message: "Subscription reactivated (fake mode)",
    };
  }

  const { stripe, subscriptionId } = requireStripeSubscription(doctorId);
  let updated: Awaited<ReturnType<Stripe["subscriptions"]["update"]>>;
  try {
    updated = await stripe.subscriptions.update(subscriptionId, {
      cancel_at_period_end: false,
    });
  } catch (err) {
    throw stripeError(err);
  }
  const renewsAt =
    stripeSubscriptionPeriodEnd(
      updated as unknown as Parameters<typeof stripeSubscriptionPeriodEnd>[0]
    ) ?? rec.renewsAt ?? null;
  setSubscriptionRecord(doctorId, {
    cancelAtPeriodEnd: false,
    cancelRequestedAt: null,
    renewsAt,
  });
  logPaymentEvent({
    doctorId,
    type: "stripe.subscription.reactivate",
    payload: { subscriptionId, renewsAt },
  });
  return {
    mode,
    status: getDoctorBillingStatus(doctorId, now)!,
    message: "Subscription reactivated",
  };
}
