/**
 * EMR phase 1 — pharmacy / laboratory plan, in the same billing abstraction as
 * the doctor plan (services/billing.ts): fake mode (default, no charge) or Stripe
 * Checkout (subscription mode) + webhooks.
 *
 *   Pharmacy: RD$2,000 / month PER LOCATION (each location = one account).
 *   Laboratory: not decided yet — LAB_PLAN_MONTHLY_AMOUNT_DOP, default = pharmacy.
 *
 * Buscar Paciente needs an active plan (or past_due inside the 7-day grace),
 * mirroring how a doctor's profile is only public with an active plan.
 */
import { freeModeConflict, isFreeMode } from "./freeMode";
import Stripe from "stripe";
import {
  LAB_PLAN_MONTHLY_AMOUNT_DOP_DEFAULT,
  PHARMACY_PLAN_MONTHLY_AMOUNT_DOP,
  PLAN_PAYMENT_GRACE_DAYS,
  isFacilityLicenseExpired,
  isFacilityVerificationCurrent,
  type FacilityBillingStatus,
  type FacilityKind,
} from "@doctoresrd/shared";
import { facilities, getFacility, type FacilityRecord } from "../data/accountStore";
import { hasProcessedStripeKey, logPaymentEvent, markStripeKeyProcessed } from "../data/billingStore";
import { addOneMonth, getBillingMode, resolveStripePriceId } from "./billing";

/** Amount from an env var, or the fallback. */
function amountFromEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n < 1_000_000 ? n : fallback;
}

/** Monthly price per location, in DOP. */
export function facilityPlanAmountDop(kind: FacilityKind): number {
  return kind === "laboratory"
    ? amountFromEnv("LAB_PLAN_MONTHLY_AMOUNT_DOP", LAB_PLAN_MONTHLY_AMOUNT_DOP_DEFAULT)
    : amountFromEnv("PHARMACY_PLAN_MONTHLY_AMOUNT_DOP", PHARMACY_PLAN_MONTHLY_AMOUNT_DOP);
}

const FACILITY_LABEL_ES: Record<FacilityKind, string> = { pharmacy: "farmacia", laboratory: "laboratorio" };

/** Lapse a cancel-pending plan whose paid period ended, and an expired grace. */
function refreshFacilitySubscription(f: FacilityRecord, now: Date = new Date()): void {
  if (
    f.subscriptionStatus === "active" &&
    f.subscriptionCancelAtPeriodEnd &&
    f.subscriptionRenewsAt &&
    Date.parse(f.subscriptionRenewsAt) <= now.getTime()
  ) {
    f.subscriptionStatus = "canceled";
    f.subscriptionCancelAtPeriodEnd = false;
  }
}

/** Gate for Buscar Paciente (and, in phase 2, record access). */
export function facilityHasActivePlan(f: FacilityRecord, now: Date = new Date()): boolean {
  if (!f.active) return false;
  // Free plan: every active pharmacy / lab counts as having a plan (RNC approval still required).
  if (isFreeMode()) return true;
  refreshFacilitySubscription(f, now);
  if (f.subscriptionStatus === "active") return true;
  if (f.subscriptionStatus === "past_due" && f.paymentGraceUntil) {
    return Date.parse(f.paymentGraceUntil) > now.getTime();
  }
  return false;
}

/** Pharmacy/laboratory subscription state. */
export function getFacilityBillingStatus(f: FacilityRecord, now: Date = new Date()): FacilityBillingStatus {
  refreshFacilitySubscription(f, now);
  return {
    mode: getBillingMode(),
    kind: f.kind,
    subscriptionStatus: f.subscriptionStatus,
    subscriptionRenewsAt: f.subscriptionRenewsAt,
    planAmountDop: facilityPlanAmountDop(f.kind),
    hasActivePlan: facilityHasActivePlan(f, now),
    canLookupPatients: facilityHasActivePlan(f, now) && isFacilityVerificationCurrent(f, now),
    verified: isFacilityVerificationCurrent(f, now),
    licenseVerifiedUntil: f.licenseVerifiedUntil ?? null,
    licenseExpired: isFacilityLicenseExpired(f, now),
    freeMode: isFreeMode(),
  };
}

/** Conflict error with a code. */
function conflict(message: string, code: string): Error {
  return Object.assign(new Error(message), { code, status: 409 });
}

/** Throws if the facility can't subscribe now. */
function assertFacilityCanSubscribe(f: FacilityRecord, now: Date = new Date()): void {
  if (isFreeMode()) throw freeModeConflict();
  refreshFacilitySubscription(f, now);
  if (f.subscriptionStatus === "active" && !f.subscriptionCancelAtPeriodEnd) {
    throw conflict("Ya tienes un plan activo para esta sucursal.", "ALREADY_SUBSCRIBED");
  }
}

/** Fake: activate the plan for one month, no charge. */
export function fakeFacilitySubscribe(facilityId: string, now: Date = new Date()): FacilityBillingStatus {
  const f = getFacility(facilityId);
  if (!f) throw Object.assign(new Error("Cuenta no encontrada"), { code: "ACCOUNT_NOT_FOUND", status: 404 });
  assertFacilityCanSubscribe(f, now);
  const renewsAt = addOneMonth(now).toISOString();
  f.subscriptionStatus = "active";
  f.subscriptionRenewsAt = renewsAt;
  f.subscriptionCancelAtPeriodEnd = false;
  f.paymentGraceUntil = null;
  logPaymentEvent({
    type: "fake.facility_subscribe",
    payload: { facilityId, kind: f.kind, renewsAt, amount: facilityPlanAmountDop(f.kind), currency: "DOP" },
  });
  return getFacilityBillingStatus(f, now);
}

/** Fake: cancel at period end (stays active until subscriptionRenewsAt). */
export function fakeFacilityCancel(facilityId: string): FacilityBillingStatus {
  const f = getFacility(facilityId);
  if (!f) throw Object.assign(new Error("Cuenta no encontrada"), { code: "ACCOUNT_NOT_FOUND", status: 404 });
  if (f.subscriptionStatus !== "active") throw conflict("No tienes un plan activo.", "NO_ACTIVE_PLAN");
  f.subscriptionCancelAtPeriodEnd = true;
  logPaymentEvent({ type: "fake.facility_cancel", payload: { facilityId, kind: f.kind } });
  return getFacilityBillingStatus(f);
}

/* ------------------------------------------------------------------ */
/* Stripe                                                              */
/* ------------------------------------------------------------------ */

function facilityPlanCheckoutMessage(kind: FacilityKind): string {
  const amount = facilityPlanAmountDop(kind).toLocaleString("en-US");
  return (
    `Plan de ${FACILITY_LABEL_ES[kind]} de RD$${amount} al mes por sucursal: se renueva automáticamente cada mes hasta que lo canceles. / ` +
    `RD$${amount} monthly ${kind === "laboratory" ? "laboratory" : "pharmacy"} plan per location: renews automatically every month until you cancel it.`
  );
}

/** Stripe checkout parameters for a facility. */
export function buildFacilityCheckoutParams(input: {
  priceId: string;
  successUrl: string;
  cancelUrl: string;
  facility: Pick<FacilityRecord, "id" | "kind" | "email">;
}): Stripe.Checkout.SessionCreateParams {
  const metadata = { facilityId: input.facility.id, facilityKind: input.facility.kind, kind: "facility_subscribe" };
  return {
    mode: "subscription",
    line_items: [{ price: input.priceId, quantity: 1 }],
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    client_reference_id: input.facility.id,
    customer_email: input.facility.email,
    metadata,
    subscription_data: { metadata },
    custom_text: { submit: { message: facilityPlanCheckoutMessage(input.facility.kind) } },
  };
}

type FacilityCheckoutResult =
  | { mode: "fake"; status: FacilityBillingStatus; message: string }
  | { mode: "stripe"; checkoutUrl: string; sessionId: string };

/** Starts the facility checkout. */
export async function startFacilityCheckout(
  facilityId: string,
  successUrl: string,
  cancelUrl: string
): Promise<FacilityCheckoutResult> {
  const f = getFacility(facilityId);
  if (!f) throw Object.assign(new Error("Cuenta no encontrada"), { code: "ACCOUNT_NOT_FOUND", status: 404 });
  assertFacilityCanSubscribe(f);
  if (getBillingMode() === "fake") {
    const status = fakeFacilitySubscribe(facilityId);
    return {
      mode: "fake",
      status,
      message: `Modo de prueba: plan de ${FACILITY_LABEL_ES[f.kind]} de RD$${status.planAmountDop.toLocaleString("en-US")}/mes activado sin cobro real.`,
    };
  }
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) throw Object.assign(new Error("Stripe not configured: set STRIPE_SECRET_KEY"), { code: "STRIPE_NOT_CONFIGURED" });
  const stripe = new Stripe(key, { apiVersion: "2026-08-26.dahlia" });
  const priceId = await resolveStripePriceId(stripe.prices, f.kind === "laboratory" ? "lab_monthly" : "pharmacy_monthly");
  const session = await stripe.checkout.sessions.create(
    buildFacilityCheckoutParams({ priceId, successUrl, cancelUrl, facility: f })
  );
  logPaymentEvent({
    type: "checkout.session.created",
    stripeEventId: session.id,
    payload: { kind: "facility_subscribe", facilityId, facilityKind: f.kind },
  });
  if (!session.url) throw Object.assign(new Error("Stripe session missing URL"), { code: "STRIPE_ERROR" });
  return { mode: "stripe", checkoutUrl: session.url, sessionId: session.id };
}

/* ---- webhooks ---- */

type Obj = Record<string, unknown>;

/** Id of an id-or-object value. */
function refId(v: unknown): string | null {
  if (!v) return null;
  if (typeof v === "string") return v;
  const id = (v as { id?: unknown }).id;
  return typeof id === "string" ? id : null;
}

/** Metadata of a Stripe object. */
function metaOf(o: Obj): Record<string, string> {
  const m = o.metadata;
  return m && typeof m === "object" ? (m as Record<string, string>) : {};
}

/** Subscription id of an invoice. */
function invoiceSubscriptionId(o: Obj): string | null {
  const parent = o.parent as { subscription_details?: { subscription?: unknown } } | undefined;
  return refId(o.subscription) ?? refId(parent?.subscription_details?.subscription);
}

/** Metadata of an invoice (or its subscription). */
function invoiceMeta(o: Obj): Record<string, string> {
  const parent = o.parent as { subscription_details?: { metadata?: Record<string, string> | null } } | undefined;
  return parent?.subscription_details?.metadata ?? {};
}

/** Facility by Stripe subscription id. */
function facilityBySubscription(subId: string | null): FacilityRecord | undefined {
  return subId ? facilities.find((f) => f.stripeSubscriptionId === subId) : undefined;
}

/**
 * The facility a Stripe event is about, or null when it is a doctor event (the
 * doctor handlers then run as before). Facility events carry
 * metadata.facilityId (checkout + subscription) or a facility's subscription id.
 */
export function facilityForStripeEvent(type: string, o: Obj): FacilityRecord | null {
  let id: string | undefined;
  if (type === "checkout.session.completed") {
    if (metaOf(o).kind !== "facility_subscribe") return null;
    id = metaOf(o).facilityId;
  } else if (type.startsWith("invoice.")) {
    id = invoiceMeta(o).facilityId || facilityBySubscription(invoiceSubscriptionId(o))?.id;
  } else if (type.startsWith("customer.subscription.")) {
    id = metaOf(o).facilityId || facilityBySubscription(refId(o.id))?.id;
  }
  return id ? getFacility(id) ?? null : null;
}

/** Applies a Stripe event to a facility. */
export function applyFacilityStripeEvent(type: string, o: Obj, f: FacilityRecord, now: Date = new Date()): void {
  if (type === "checkout.session.completed") {
    const key = typeof o.id === "string" ? `cs:${o.id}` : null;
    if (key && hasProcessedStripeKey(key)) return;
    if (o.payment_status === "unpaid") return;
    f.subscriptionStatus = "active";
    f.subscriptionCancelAtPeriodEnd = false;
    f.paymentGraceUntil = null;
    f.stripeSubscriptionId = refId(o.subscription) ?? f.stripeSubscriptionId;
    f.stripeCustomerId = refId(o.customer) ?? f.stripeCustomerId;
    f.subscriptionRenewsAt = f.subscriptionRenewsAt ?? addOneMonth(now).toISOString();
    if (key) markStripeKeyProcessed(key);
  } else if (type === "invoice.paid") {
    const lines = (o.lines as { data?: Array<{ period?: { end?: number } }> } | undefined)?.data ?? [];
    const end = lines.map((l) => l.period?.end ?? 0).reduce((a, b) => Math.max(a, b), 0);
    f.subscriptionStatus = "active";
    f.paymentGraceUntil = null;
    if (end > 0) f.subscriptionRenewsAt = new Date(end * 1000).toISOString();
  } else if (type === "invoice.payment_failed") {
    f.subscriptionStatus = "past_due";
    f.paymentGraceUntil = new Date(now.getTime() + PLAN_PAYMENT_GRACE_DAYS * 86_400_000).toISOString();
  } else if (type === "customer.subscription.updated") {
    f.subscriptionCancelAtPeriodEnd = Boolean(o.cancel_at_period_end);
    const status = String(o.status ?? "");
    if (status === "active" || status === "trialing") f.subscriptionStatus = "active";
    else if (status === "past_due" || status === "unpaid") f.subscriptionStatus = "past_due";
    else if (status === "canceled" || status === "incomplete_expired") f.subscriptionStatus = "canceled";
  } else if (type === "customer.subscription.deleted") {
    f.subscriptionStatus = "canceled";
    f.subscriptionCancelAtPeriodEnd = false;
    f.stripeSubscriptionId = null;
  }
  logPaymentEvent({
    type: `facility.${type}`,
    stripeEventId: typeof o.id === "string" ? o.id : null,
    payload: { facilityId: f.id, kind: f.kind, subscriptionStatus: f.subscriptionStatus },
  });
}
