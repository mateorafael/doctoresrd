/** Split out of billing.ts (pure refactor, no behavior change). Stripe webhook handling (checkout completed, invoices, grace). */
import { BOOST_AMOUNT_DOP, PLAN_AMOUNT_DOP, PLAN_PAYMENT_GRACE_DAYS, isPlanInterval, type PlanInterval } from "@doctoresrd/shared";
import { getDoctor } from "../data/fake";
import { findDoctorIdByStripeSubscription, getSubscriptionRecord, hasProcessedStripeKey, logPaymentEvent, markStripeKeyProcessed, setSubscriptionRecord } from "../data/billingStore";
import { getPaymentGraceUntil, setPaymentGraceUntil } from "../data/planGrace";
import { isBoostActive } from "./boostFairness";
import { applyStripeSubscriptionDeleted, applyStripeSubscriptionUpdated, type StripeSubscriptionLike } from "./subscriptionLifecycle";
import { applyFacilityStripeEvent, facilityForStripeEvent } from "./facilityBilling";
import { activatePlan, computeBoostExpiry, getBillingMode, getStripe, log, type BillingMode } from "./billing";

type CheckoutSessionLike = {
  id?: string;
  client_reference_id?: string | null;
  metadata?: Record<string, string> | null;
  payment_status?: string | null;
  subscription?: string | { id?: string } | null;
};

type InvoiceLike = {
  id?: string;
  subscription?: string | { id?: string } | null;
  parent?: {
    subscription_details?: {
      subscription?: string | { id?: string } | null;
      metadata?: Record<string, string> | null;
    } | null;
  } | null;
  lines?: { data?: Array<{ period?: { end?: number | null } | null }> } | null;
};

/** Id of a value that is an id or an expanded object. */
function refId(v: string | { id?: string } | null | undefined): string | null {
  if (!v) return null;
  if (typeof v === "string") return v;
  return v.id ?? null;
}

/** Unix seconds to ISO. */
export function unixToIso(sec: number | null | undefined): string | null {
  if (typeof sec !== "number" || !Number.isFinite(sec) || sec <= 0) return null;
  return new Date(sec * 1000).toISOString();
}

/** Best-effort: read the current period end of a Stripe subscription. */
async function fetchSubscriptionRenewsAt(subscriptionId: string): Promise<string | null> {
  const stripe = getStripe();
  if (!stripe) return null;
  try {
    const sub = (await stripe.subscriptions.retrieve(subscriptionId)) as unknown as {
      current_period_end?: number;
      items?: { data?: Array<{ current_period_end?: number }> };
    };
    return unixToIso(sub.items?.data?.[0]?.current_period_end ?? sub.current_period_end);
  } catch (err) {
    log.warn({ err: { message: err instanceof Error ? err.message : String(err) } }, "could not read subscription period");
    return null;
  }
}

/** Applies a finished checkout. */
async function applyCheckoutCompleted(
  session: CheckoutSessionLike,
  now: Date = new Date()
): Promise<void> {
  const doctorId =
    session.metadata?.doctorId ||
    session.client_reference_id ||
    undefined;
  const kind = session.metadata?.kind || "subscribe";
  if (!doctorId) {
    logPaymentEvent({
      type: "checkout.session.completed.missing_doctor",
      stripeEventId: session.id ?? null,
      payload: session,
    });
    return;
  }

  // Idempotency: a checkout session is applied at most once, even when Stripe
  // delivers checkout.session.completed again under a different event id.
  const sessionKey = session.id ? `cs:${session.id}` : null;
  if (sessionKey && hasProcessedStripeKey(sessionKey)) {
    logPaymentEvent({
      doctorId,
      type: "checkout.session.completed.duplicate_ignored",
      stripeEventId: session.id ?? null,
      payload: { kind },
    });
    return;
  }

  if (session.payment_status === "unpaid") {
    logPaymentEvent({
      doctorId,
      type: "checkout.session.completed.unpaid",
      stripeEventId: session.id ?? null,
      payload: { kind },
    });
    return;
  }

  const doc = getDoctor(doctorId);
  if (!doc) {
    logPaymentEvent({
      doctorId,
      type: "checkout.session.completed.doctor_not_found",
      stripeEventId: session.id ?? null,
      payload: session,
    });
    return;
  }

  if (sessionKey) markStripeKeyProcessed(sessionKey);

  let note: string | undefined;
  if (kind === "boost") {
    // Checkout is refused while a boost is active, so this only happens when two
    // sessions were opened before either was paid. The doctor paid twice, so the
    // second payment adds 72h after the current expiry instead of being lost.
    const active = isBoostActive(doc.isBoosted, doc.boostExpiresAt ?? null, now);
    const base =
      active && doc.boostExpiresAt ? new Date(doc.boostExpiresAt) : now;
    if (active) note = "boost_extended_from_current_expiry";
    doc.isBoosted = true;
    doc.boostExpiresAt = computeBoostExpiry(base).toISOString();
  } else {
    const subscriptionId = refId(session.subscription);
    const existing = getSubscriptionRecord(doctorId);
    if (
      doc.subscriptionStatus === "active" &&
      existing.stripeSubscriptionId &&
      subscriptionId &&
      existing.stripeSubscriptionId !== subscriptionId
    ) {
      // Two subscription checkouts were completed. Keep the original and flag the
      // extra one for manual cancel/refund instead of silently replacing it.
      note = "duplicate_subscription_needs_refund";
      logPaymentEvent({
        doctorId,
        type: "checkout.session.completed.duplicate_subscription",
        stripeEventId: session.id ?? null,
        payload: {
          keptSubscriptionId: existing.stripeSubscriptionId,
          extraSubscriptionId: subscriptionId,
        },
      });
    } else {
      const plan: PlanInterval = isPlanInterval(session.metadata?.plan)
        ? session.metadata!.plan as PlanInterval
        : "monthly";
      const renewsAt = subscriptionId
        ? await fetchSubscriptionRenewsAt(subscriptionId)
        : null;
      const exNumber = session.metadata?.exequaturNumber?.trim();
      const exSpecialty =
        session.metadata?.exequaturSpecialtyId?.trim() ||
        doc.exequaturSpecialtyId ||
        doc.specialtyId;
      const exequatur =
        exNumber && exSpecialty
          ? { exequaturNumber: exNumber, specialtyId: exSpecialty }
          : doc.exequaturNumber && exSpecialty
            ? { exequaturNumber: doc.exequaturNumber, specialtyId: exSpecialty }
            : null;
      activatePlan(
        doc,
        plan,
        {
          renewsAt: renewsAt ?? existing.renewsAt ?? null,
          stripeSubscriptionId: subscriptionId ?? existing.stripeSubscriptionId ?? null,
        },
        exequatur,
        "checkout.session.completed"
      );
    }
  }

  logPaymentEvent({
    doctorId,
    type: "checkout.session.completed",
    stripeEventId: session.id ?? null,
    payload: {
      kind,
      note,
      plan: kind === "boost" ? undefined : getSubscriptionRecord(doctorId).plan ?? null,
      subscriptionStatus: doc.subscriptionStatus,
      subscriptionRenewsAt: getSubscriptionRecord(doctorId).renewsAt ?? null,
      isBoosted: doc.isBoosted,
      boostExpiresAt: doc.boostExpiresAt ?? null,
      amount:
        kind === "boost"
          ? BOOST_AMOUNT_DOP
          : PLAN_AMOUNT_DOP[getSubscriptionRecord(doctorId).plan ?? "monthly"],
      currency: "DOP",
      verificationStatus: doc.verificationStatus ?? "none",
    },
  });
}

/** Subscription renewal paid: keep it active and move the renewal date forward. */
function applyInvoicePaid(invoice: InvoiceLike): void {
  const details = invoice.parent?.subscription_details ?? null;
  const subscriptionId = refId(invoice.subscription) ?? refId(details?.subscription);
  if (!subscriptionId) return; // one-time payment (boost), nothing to do
  const doctorId =
    findDoctorIdByStripeSubscription(subscriptionId) ?? details?.metadata?.doctorId ?? null;
  const doc = doctorId ? getDoctor(doctorId) : undefined;
  if (!doctorId || !doc) {
    logPaymentEvent({
      doctorId,
      type: "invoice.paid.doctor_not_found",
      stripeEventId: invoice.id ?? null,
      payload: { subscriptionId },
    });
    return;
  }
  const existing = getSubscriptionRecord(doctorId);
  if (existing.endedStripeSubscriptionId === subscriptionId) {
    // Late invoice for a subscription that already ended (canceled): don't revive it.
    logPaymentEvent({
      doctorId,
      type: "invoice.paid.subscription_ended",
      stripeEventId: invoice.id ?? null,
      payload: { subscriptionId },
    });
    return;
  }
  if (existing.stripeSubscriptionId && existing.stripeSubscriptionId !== subscriptionId) {
    // Invoice for an extra (duplicate) subscription; don't let it overwrite the kept one.
    logPaymentEvent({
      doctorId,
      type: "invoice.paid.other_subscription",
      stripeEventId: invoice.id ?? null,
      payload: { subscriptionId, keptSubscriptionId: existing.stripeSubscriptionId },
    });
    return;
  }
  const periodEnd = unixToIso(invoice.lines?.data?.[0]?.period?.end ?? null);
  doc.subscriptionStatus = "active";
  doc.active = true;
  setPaymentGraceUntil(doctorId, null);
  setSubscriptionRecord(doctorId, {
    stripeSubscriptionId: subscriptionId,
    renewsAt: periodEnd ?? existing.renewsAt ?? null,
    paymentFailedAt: null,
  });
  logPaymentEvent({
    doctorId,
    type: "invoice.paid",
    stripeEventId: invoice.id ?? null,
    payload: { subscriptionId, renewsAt: periodEnd },
  });
}

/**
 * Renewal payment failed (invoice.payment_failed): the plan becomes past_due. The
 * profile stays public for PLAN_PAYMENT_GRACE_DAYS from the first failure while Stripe
 * retries; after that it is inactive until a payment succeeds (invoice.paid) or the
 * subscription ends (customer.subscription.deleted).
 */
function applyInvoicePaymentFailed(invoice: InvoiceLike, now: Date = new Date()): void {
  const details = invoice.parent?.subscription_details ?? null;
  const subscriptionId = refId(invoice.subscription) ?? refId(details?.subscription);
  if (!subscriptionId) return; // one-time payment (boost): nothing to change
  const doctorId =
    findDoctorIdByStripeSubscription(subscriptionId) ?? details?.metadata?.doctorId ?? null;
  const doc = doctorId ? getDoctor(doctorId) : undefined;
  if (!doctorId || !doc) {
    logPaymentEvent({
      doctorId,
      type: "invoice.payment_failed.doctor_not_found",
      stripeEventId: invoice.id ?? null,
      payload: { subscriptionId },
    });
    return;
  }
  const existing = getSubscriptionRecord(doctorId);
  if (
    existing.endedStripeSubscriptionId === subscriptionId ||
    (existing.stripeSubscriptionId && existing.stripeSubscriptionId !== subscriptionId) ||
    doc.subscriptionStatus === "canceled" ||
    doc.subscriptionStatus === "none"
  ) {
    logPaymentEvent({
      doctorId,
      type: "invoice.payment_failed.ignored",
      stripeEventId: invoice.id ?? null,
      payload: { subscriptionId, subscriptionStatus: doc.subscriptionStatus },
    });
    return;
  }
  startPaymentGrace(doctorId, now);
  logPaymentEvent({
    doctorId,
    type: "invoice.payment_failed",
    stripeEventId: invoice.id ?? null,
    payload: {
      subscriptionId,
      subscriptionStatus: doc.subscriptionStatus,
      paymentGraceUntil: getPaymentGraceUntil(doctorId),
    },
  });
}

/** Mark past_due and start the grace window (kept if one is already running). */
function startPaymentGrace(doctorId: string, now: Date = new Date()): void {
  const doc = getDoctor(doctorId);
  if (!doc) return;
  doc.subscriptionStatus = "past_due";
  if (!getPaymentGraceUntil(doctorId)) {
    setPaymentGraceUntil(
      doctorId,
      new Date(now.getTime() + PLAN_PAYMENT_GRACE_DAYS * 24 * 60 * 60 * 1000).toISOString()
    );
  }
  if (!getSubscriptionRecord(doctorId).paymentFailedAt) {
    setSubscriptionRecord(doctorId, { paymentFailedAt: now.toISOString() });
  }
}

/**
 * Unsigned (loose JSON) webhooks are only for local dev/tests: never in
 * production unless ALLOW_UNSIGNED_WEBHOOKS=true is set explicitly.
 */
export function allowUnsignedWebhooks(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.ALLOW_UNSIGNED_WEBHOOKS?.trim().toLowerCase() === "true") return true;
  return env.NODE_ENV !== "production";
}

/**
 * Verify Stripe signature when STRIPE_WEBHOOK_SECRET is set;
 * otherwise loose-parse JSON (fake / local testing, never production).
 *
 * Idempotent: an event id is applied at most once (Stripe retries deliveries), and a
 * checkout session is applied at most once (see applyCheckoutCompleted).
 */
export async function handleStripeWebhook(
  rawBody: Buffer | string,
  signature: string | undefined
): Promise<{ received: boolean; mode: BillingMode; duplicate?: boolean }> {
  const mode = getBillingMode();
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  const stripe = getStripe();

  let event: {
    id?: string;
    type: string;
    created?: number;
    data: { object: Record<string, unknown> };
  };

  if (webhookSecret && !signature) {
    // With a secret configured every event must be signed: never loose-parse.
    throw Object.assign(new Error("Missing Stripe-Signature header"), {
      code: "WEBHOOK_SIGNATURE_INVALID",
    });
  }

  if (!webhookSecret && !allowUnsignedWebhooks()) {
    // Production without STRIPE_WEBHOOK_SECRET: unsigned events could forge
    // payments/cancellations for any doctor, so nothing is accepted.
    throw Object.assign(new Error("Stripe webhook is not configured (STRIPE_WEBHOOK_SECRET missing)"), {
      code: "WEBHOOK_SIGNATURE_INVALID",
    });
  }

  if (stripe && webhookSecret && signature) {
    try {
      const verified = stripe.webhooks.constructEvent(
        rawBody,
        signature,
        webhookSecret
      );
      event = verified as unknown as typeof event;
    } catch (err) {
      throw Object.assign(
        new Error(
          `Webhook signature verification failed: ${err instanceof Error ? err.message : String(err)}`
        ),
        { code: "WEBHOOK_SIGNATURE_INVALID" }
      );
    }
  } else {
    // Loose parse for fake / local without secret
    const text =
      typeof rawBody === "string" ? rawBody : rawBody.toString("utf8");
    event = JSON.parse(text);
  }

  const eventKey = event.id ? `evt:${event.id}` : null;
  if (eventKey && hasProcessedStripeKey(eventKey)) {
    logPaymentEvent({
      type: "webhook.duplicate_ignored",
      stripeEventId: event.id ?? null,
      payload: { type: event.type },
    });
    return { received: true, mode, duplicate: true };
  }

  logPaymentEvent({
    type: `webhook.${event.type}`,
    stripeEventId: event.id ?? null,
    payload: { type: event.type },
  });

  // EMR phase 1: pharmacy / lab subscriptions have their own (small) handler.
  const facility = facilityForStripeEvent(event.type, event.data.object);
  if (facility) {
    applyFacilityStripeEvent(event.type, event.data.object, facility);
  } else if (event.type === "checkout.session.completed") {
    await applyCheckoutCompleted(event.data.object as CheckoutSessionLike);
  } else if (event.type === "invoice.paid") {
    applyInvoicePaid(event.data.object as InvoiceLike);
  } else if (event.type === "invoice.payment_failed") {
    applyInvoicePaymentFailed(event.data.object as InvoiceLike);
  } else if (event.type === "customer.subscription.updated") {
    applyStripeSubscriptionUpdated(event.data.object as StripeSubscriptionLike, {
      eventId: event.id ?? null,
      eventCreated: event.created ?? null,
    });
  } else if (event.type === "customer.subscription.deleted") {
    applyStripeSubscriptionDeleted(event.data.object as StripeSubscriptionLike, {
      eventId: event.id ?? null,
      eventCreated: event.created ?? null,
    });
  }

  // Mark only after a successful apply so a failed attempt can be retried by Stripe.
  if (eventKey) markStripeKeyProcessed(eventKey);

  return { received: true, mode };
}
