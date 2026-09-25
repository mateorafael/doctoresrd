/**
 * Billing: fake credits (default) or Stripe Checkout test mode.
 *
 * BILLING_MODE=fake when STRIPE_SECRET_KEY is empty (default).
 * When Stripe keys are present, creates Checkout Sessions and processes webhooks.
 * Doctor.subscriptionStatus / isBoosted / boostExpiresAt (24h from purchase).
 */
import Stripe from "stripe";
import {
  BOOST_AMOUNT_DOP,
  BOOST_DURATION_MS,
  EXEQUATUR_VERIFY_AMOUNT_DOP,
  MONTHLY_SUBSCRIPTION_AMOUNT_DOP,
} from "@doctoresrd/shared";
import { getDoctor, specialties } from "../data/fake";
import {
  findDoctorIdByStripeSubscription,
  getSubscriptionRecord,
  hasProcessedStripeKey,
  logPaymentEvent,
  markStripeKeyProcessed,
  setSubscriptionRecord,
} from "../data/billingStore";
import { isBoostActive } from "./boostFairness";
import {
  assertNoConflict,
  boostConflict,
  BillingConflictError,
  cancelSubscriptionConflict,
  reactivateSubscriptionConflict,
  subscriptionConflict,
  verificationConflict,
} from "./billingGuards";
import {
  applyStripeSubscriptionDeleted,
  applyStripeSubscriptionUpdated,
  isCancelPending,
  lapseEndedSubscriptions,
  type StripeSubscriptionLike,
} from "./subscriptionLifecycle";

export type BillingMode = "fake" | "stripe";

export function getBillingMode(): BillingMode {
  const explicit = process.env.BILLING_MODE?.trim().toLowerCase();
  if (explicit === "fake") return "fake";
  if (explicit === "stripe") return "stripe";
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  return key ? "stripe" : "fake";
}

function getStripe(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) return null;
  return new Stripe(key, { apiVersion: "2026-08-26.dahlia" });
}


export type BillingStatus = {
  mode: BillingMode;
  doctorId: string;
  subscriptionStatus: string;
  /** Next renewal (end of current period) when known; null otherwise (and while canceling). */
  subscriptionRenewsAt: string | null;
  /** Doctor canceled: stays active (and public) until subscriptionEndsAt, no more charges. */
  subscriptionCancelAtPeriodEnd: boolean;
  /** End of the period already paid, only while cancel-pending; null otherwise. */
  subscriptionEndsAt: string | null;
  isBoosted: boolean;
  boostExpiresAt: string | null;
  verificationStatus: string;
  licenseVerifiedUntil: string | null;
};

export function computeBoostExpiry(from: Date = new Date()): Date {
  return new Date(from.getTime() + BOOST_DURATION_MS);
}

export function getDoctorBillingStatus(
  doctorId: string,
  now: Date = new Date()
): BillingStatus | null {
  const doc = getDoctor(doctorId);
  if (!doc) return null;
  lapseEndedSubscriptions(now, doctorId);
  const record = getSubscriptionRecord(doctorId);
  const active = doc.subscriptionStatus === "active";
  const canceling = active && isCancelPending(doctorId, now);
  const boostExpiresAt = doc.boostExpiresAt ?? null;
  return {
    mode: getBillingMode(),
    doctorId,
    subscriptionStatus: doc.subscriptionStatus,
    subscriptionRenewsAt: active && !canceling ? record.renewsAt ?? null : null,
    subscriptionCancelAtPeriodEnd: canceling,
    subscriptionEndsAt: canceling ? record.renewsAt ?? null : null,
    isBoosted: isBoostActive(doc.isBoosted, boostExpiresAt),
    boostExpiresAt,
    verificationStatus: doc.verificationStatus ?? "none",
    licenseVerifiedUntil: doc.licenseVerifiedUntil ?? null,
  };
}

/** Same day next month (clamped to the month's last day), for fake renewals. */
export function addOneMonth(from: Date): Date {
  const d = new Date(from.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + 1);
  const lastDay = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)
  ).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

function requireDoctor(doctorId: string) {
  const doc = getDoctor(doctorId);
  if (!doc) throw Object.assign(new Error("Doctor not found"), { code: "DOCTOR_NOT_FOUND" });
  return doc;
}

/** Throws BillingConflictError (409) while the subscription is active. */
export function assertCanSubscribe(doctorId: string) {
  const doc = requireDoctor(doctorId);
  assertNoConflict(
    subscriptionConflict(doc, getSubscriptionRecord(doctorId).renewsAt ?? null)
  );
  return doc;
}

/** Throws BillingConflictError (409) while a boost is active. */
export function assertCanBoost(doctorId: string, now: Date = new Date()) {
  const doc = requireDoctor(doctorId);
  assertNoConflict(boostConflict(doc, now));
  return doc;
}

/** Throws BillingConflictError (409) when verification is pending or verified. */
export function assertCanVerify(doctorId: string, now: Date = new Date()) {
  const doc = requireDoctor(doctorId);
  assertNoConflict(verificationConflict(doc, now));
  return doc;
}

/** Fake: immediately mark subscription active (renews in one month). */
export function fakeSubscribe(doctorId: string, now: Date = new Date()) {
  const doc = assertCanSubscribe(doctorId);
  const renewsAt = addOneMonth(now).toISOString();
  doc.subscriptionStatus = "active";
  doc.active = true;
  setSubscriptionRecord(doctorId, { renewsAt, cancelAtPeriodEnd: false, cancelRequestedAt: null });
  logPaymentEvent({
    doctorId,
    type: "fake.subscribe",
    payload: {
      subscriptionStatus: "active",
      renewsAt,
      amount: MONTHLY_SUBSCRIPTION_AMOUNT_DOP,
      currency: "DOP",
    },
  });
  return getDoctorBillingStatus(doctorId)!;
}

/** Fake: charge RD$100 and enable boost for 24 hours. */
export function fakeBoost(doctorId: string, now: Date = new Date()) {
  const doc = assertCanBoost(doctorId, now);
  const expires = computeBoostExpiry(now);
  doc.isBoosted = true;
  doc.boostExpiresAt = expires.toISOString();
  logPaymentEvent({
    doctorId,
    type: "fake.boost",
    payload: {
      isBoosted: true,
      boostExpiresAt: expires.toISOString(),
      amount: BOOST_AMOUNT_DOP,
      currency: "DOP",
      durationMs: BOOST_DURATION_MS,
    },
  });
  return getDoctorBillingStatus(doctorId)!;
}

/**
 * Shown above the Stripe Checkout pay button (item 7): the subscription renews by
 * itself every month until the doctor cancels it. Checkout's locale is picked by
 * Stripe, so the message is bilingual (Spanish first).
 */
export const SUBSCRIBE_CHECKOUT_SUBMIT_MESSAGE =
  `La suscripción de RD$${MONTHLY_SUBSCRIPTION_AMOUNT_DOP} se cobra automáticamente cada mes hasta que la canceles. ` +
  `Puedes cancelarla cuando quieras desde tu Área de médico en DoctoresRD. / ` +
  `The RD$${MONTHLY_SUBSCRIPTION_AMOUNT_DOP} subscription is charged automatically every month until you cancel it. ` +
  `You can cancel anytime from your Doctor Area on DoctoresRD.`;

/** Boost is a one-time payment for 24 hours; it never renews. */
export const BOOST_CHECKOUT_SUBMIT_MESSAGE =
  `Pago único de RD$${BOOST_AMOUNT_DOP}, no se renueva: tu perfil queda destacado por 24 horas. / ` +
  `One-time payment of RD$${BOOST_AMOUNT_DOP}, does not renew: your profile is boosted for 24 hours.`;

type CheckoutParamsInput = {
  priceId: string;
  successUrl: string;
  cancelUrl: string;
  doctorId: string;
  email?: string | null;
};

export function buildSubscribeCheckoutParams(
  input: CheckoutParamsInput
): Stripe.Checkout.SessionCreateParams {
  return {
    mode: "subscription",
    line_items: [{ price: input.priceId, quantity: 1 }],
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    client_reference_id: input.doctorId,
    customer_email: input.email ?? undefined,
    metadata: { doctorId: input.doctorId, kind: "subscribe" },
    // Lets invoice.paid (renewals) find the doctor via subscription metadata.
    subscription_data: { metadata: { doctorId: input.doctorId } },
    custom_text: { submit: { message: SUBSCRIBE_CHECKOUT_SUBMIT_MESSAGE } },
  };
}

export function buildBoostCheckoutParams(
  input: CheckoutParamsInput
): Stripe.Checkout.SessionCreateParams {
  return {
    mode: "payment",
    line_items: [{ price: input.priceId, quantity: 1 }],
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    client_reference_id: input.doctorId,
    customer_email: input.email ?? undefined,
    metadata: { doctorId: input.doctorId, kind: "boost" },
    custom_text: { submit: { message: BOOST_CHECKOUT_SUBMIT_MESSAGE } },
  };
}

export type CheckoutResult =
  | { mode: "fake"; status: BillingStatus; message: string }
  | { mode: "stripe"; checkoutUrl: string; sessionId: string };

export async function startSubscribeCheckout(
  doctorId: string,
  successUrl: string,
  cancelUrl: string
): Promise<CheckoutResult> {
  const doc = assertCanSubscribe(doctorId);
  const mode = getBillingMode();
  if (mode === "fake") {
    const status = fakeSubscribe(doctorId);
    return {
      mode: "fake",
      status,
      message: `Fake subscribe: RD$${MONTHLY_SUBSCRIPTION_AMOUNT_DOP}/mes — suscripción activa (sin cargo Stripe).`,
    };
  }

  const stripe = getStripe();
  const priceId = process.env.STRIPE_PRICE_MONTHLY?.trim();
  if (!stripe || !priceId) {
    throw Object.assign(
      new Error("Stripe not configured: set STRIPE_SECRET_KEY and STRIPE_PRICE_MONTHLY"),
      { code: "STRIPE_NOT_CONFIGURED" }
    );
  }

  const session = await stripe.checkout.sessions.create(
    buildSubscribeCheckoutParams({ priceId, successUrl, cancelUrl, doctorId, email: doc.email })
  );

  logPaymentEvent({
    doctorId,
    type: "checkout.session.created",
    stripeEventId: session.id,
    payload: { kind: "subscribe", url: session.url },
  });

  if (!session.url) {
    throw Object.assign(new Error("Stripe session missing URL"), {
      code: "STRIPE_ERROR",
    });
  }

  return { mode: "stripe", checkoutUrl: session.url, sessionId: session.id };
}

export async function startBoostCheckout(
  doctorId: string,
  successUrl: string,
  cancelUrl: string
): Promise<CheckoutResult> {
  const doc = assertCanBoost(doctorId);
  const mode = getBillingMode();
  if (mode === "fake") {
    const status = fakeBoost(doctorId);
    return {
      mode: "fake",
      status,
      message: `Fake boost: RD$${BOOST_AMOUNT_DOP} (pago único, no se renueva) — destacado por 24 horas (sin cargo Stripe).`,
    };
  }

  const stripe = getStripe();
  const priceId = process.env.STRIPE_PRICE_BOOST?.trim();
  if (!stripe || !priceId) {
    throw Object.assign(
      new Error("Stripe not configured: set STRIPE_SECRET_KEY and STRIPE_PRICE_BOOST"),
      { code: "STRIPE_NOT_CONFIGURED" }
    );
  }

  const session = await stripe.checkout.sessions.create(
    buildBoostCheckoutParams({ priceId, successUrl, cancelUrl, doctorId, email: doc.email })
  );

  logPaymentEvent({
    doctorId,
    type: "checkout.session.created",
    stripeEventId: session.id,
    payload: { kind: "boost", url: session.url },
  });

  if (!session.url) {
    throw Object.assign(new Error("Stripe session missing URL"), {
      code: "STRIPE_ERROR",
    });
  }

  return { mode: "stripe", checkoutUrl: session.url, sessionId: session.id };
}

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

function refId(v: string | { id?: string } | null | undefined): string | null {
  if (!v) return null;
  if (typeof v === "string") return v;
  return v.id ?? null;
}

function unixToIso(sec: number | null | undefined): string | null {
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
    console.warn(
      "[billing] could not read subscription period:",
      err instanceof Error ? err.message : String(err)
    );
    return null;
  }
}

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
    // second payment adds 24h after the current expiry instead of being lost.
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
      doc.subscriptionStatus = "active";
      doc.active = true;
      const renewsAt = subscriptionId
        ? await fetchSubscriptionRenewsAt(subscriptionId)
        : null;
      setSubscriptionRecord(doctorId, {
        stripeSubscriptionId: subscriptionId ?? existing.stripeSubscriptionId ?? null,
        renewsAt: renewsAt ?? existing.renewsAt ?? null,
        cancelAtPeriodEnd: false,
        cancelRequestedAt: null,
      });
    }
  }

  logPaymentEvent({
    doctorId,
    type: "checkout.session.completed",
    stripeEventId: session.id ?? null,
    payload: {
      kind,
      note,
      subscriptionStatus: doc.subscriptionStatus,
      subscriptionRenewsAt: getSubscriptionRecord(doctorId).renewsAt ?? null,
      isBoosted: doc.isBoosted,
      boostExpiresAt: doc.boostExpiresAt ?? null,
      amount: kind === "boost" ? BOOST_AMOUNT_DOP : undefined,
      currency: kind === "boost" ? "DOP" : undefined,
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
  setSubscriptionRecord(doctorId, {
    stripeSubscriptionId: subscriptionId,
    renewsAt: periodEnd ?? existing.renewsAt ?? null,
  });
  logPaymentEvent({
    doctorId,
    type: "invoice.paid",
    stripeEventId: invoice.id ?? null,
    payload: { subscriptionId, renewsAt: periodEnd },
  });
}

/**
 * Verify Stripe signature when STRIPE_WEBHOOK_SECRET is set;
 * otherwise loose-parse JSON (fake / local testing).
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

  if (event.type === "checkout.session.completed") {
    await applyCheckoutCompleted(event.data.object as CheckoutSessionLike);
  } else if (event.type === "invoice.paid") {
    applyInvoicePaid(event.data.object as InvoiceLike);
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

export type SubscriptionChangeResult = {
  mode: BillingMode;
  status: BillingStatus;
  message: string;
};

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

function stripeError(err: unknown): Error {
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

/** Fake: charge RD$500 and set verificationStatus pending (admin must approve). */
export function fakeVerifyExequatur(
  doctorId: string,
  input: { exequaturNumber: string; specialtyId: string }
) {
  // Refuse before validating fields: a pending/verified doctor can't pay again at all.
  const doc = assertCanVerify(doctorId);

  const exequaturNumber = String(input.exequaturNumber ?? "").trim();
  const specialtyId = String(input.specialtyId ?? "").trim();
  if (!exequaturNumber || !specialtyId) {
    throw Object.assign(new Error("exequaturNumber and specialtyId are required"), {
      code: "MISSING_FIELDS",
    });
  }
  const spec = specialties.find((s) => s.id === specialtyId);
  if (!spec) {
    throw Object.assign(new Error("Invalid specialtyId"), { code: "INVALID_SPECIALTY" });
  }

  doc.exequaturNumber = exequaturNumber;
  doc.exequaturSpecialtyId = specialtyId;
  doc.verificationStatus = "pending";

  logPaymentEvent({
    doctorId,
    type: "verify_exequatur",
    payload: {
      amount: EXEQUATUR_VERIFY_AMOUNT_DOP,
      currency: "DOP",
      exequaturNumber,
      specialtyId,
      verificationStatus: "pending",
    },
  });

  return {
    mode: "fake" as const,
    amount: EXEQUATUR_VERIFY_AMOUNT_DOP,
    currency: "DOP" as const,
    verificationStatus: doc.verificationStatus,
    exequaturNumber: doc.exequaturNumber,
    exequaturSpecialtyId: doc.exequaturSpecialtyId,
    message: `Pago de RD$${EXEQUATUR_VERIFY_AMOUNT_DOP} registrado. Verificación pendiente de aprobación.`,
  };
}

export function adminResolveVerification(
  doctorId: string,
  action: "approve" | "reject"
) {
  const doc = getDoctor(doctorId);
  if (!doc) throw Object.assign(new Error("Doctor not found"), { code: "DOCTOR_NOT_FOUND" });
  if (action === "approve") {
    doc.verificationStatus = "verified";
    const until = new Date();
    until.setFullYear(until.getFullYear() + 1);
    doc.licenseVerifiedUntil = until.toISOString();
  } else if (action === "reject") {
    doc.verificationStatus = "rejected";
  } else {
    throw Object.assign(new Error("action must be approve or reject"), {
      code: "INVALID_ACTION",
    });
  }
  logPaymentEvent({
    doctorId,
    type: `admin.verification.${action}`,
    payload: {
      verificationStatus: doc.verificationStatus,
      licenseVerifiedUntil: doc.licenseVerifiedUntil ?? null,
    },
  });
  return doc;
}
