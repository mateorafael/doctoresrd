/**
 * Billing (item 20): ONE DoctoresRD plan + boost, fake credits (default) or Stripe.
 *
 * - Plan: RD$500/month or RD$5,400/year (10% off), recurring until canceled. It makes
 *   the profile public and includes the exequátur verification (paying submits the
 *   exequátur for review; the verified seal still needs admin approval).
 * - Boost: RD$500 one-time payment, 3 days (72h), only with an active plan.
 *
 * BILLING_MODE=fake when STRIPE_SECRET_KEY is empty (default): payments apply
 * immediately with no charge, so the whole flow can be exercised in production.
 * With Stripe keys: Checkout Sessions (subscription mode for the plan, payment mode for
 * the boost) and webhooks (checkout.session.completed, invoice.paid,
 * invoice.payment_failed, customer.subscription.updated/deleted).
 */
import Stripe from "stripe";
import { BOOST_AMOUNT_DOP, BOOST_DURATION_HOURS, BOOST_DURATION_MS, PLAN_AMOUNT_DOP, isPlanInterval, type PlanInterval } from "@doctoresrd/shared";
import { getDoctor, isPubliclyListedAt, specialties } from "../data/fake";
import type { DoctorProfile } from "@doctoresrd/shared";
import { getSubscriptionRecord, logPaymentEvent, setSubscriptionRecord } from "../data/billingStore";
import { getPaymentGraceUntil, setPaymentGraceUntil } from "../data/planGrace";
import { isBoostActive } from "./boostFairness";
import { assertNoConflict, boostConflict, isVerificationCurrent, planRequiredConflict, subscriptionConflict } from "./billingGuards";
import { isCancelPending, lapseEndedSubscriptions } from "./subscriptionLifecycle";
import { moduleLogger } from "../observability/logger";
import { freeModeConflict, isFreeMode } from "./freeMode";
export { STRIPE_PRICE_SPECS, buildBoostCheckoutParams, buildSubscribeCheckoutParams, resetPriceCacheForTests, resolveStripePriceId, startBoostCheckout, startSubscribeCheckout } from "./billingCheckout";
export { allowUnsignedWebhooks, handleStripeWebhook } from "./billingWebhooks";
export { cancelSubscription, reactivateSubscription } from "./billingSubscription";
export { adminResolveVerification, resubmitVerification } from "./billingVerification";

/** Billing logger. */
export const log = moduleLogger("billing");

/** Payment backend in use. */
export type BillingMode = "fake" | "stripe" | "azul" | "handypay";

/** Payment backend from the environment. */
export function getBillingMode(): BillingMode {
  const explicit = process.env.BILLING_MODE?.trim().toLowerCase();
  if (explicit === "fake") return "fake";
  if (explicit === "stripe") return "stripe";
  if (explicit === "azul") return "azul";
  if (explicit === "handypay") return "handypay";
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  return key ? "stripe" : "fake";
}

/** Stripe client when Stripe is configured. */
export function getStripe(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) return null;
  return new Stripe(key, { apiVersion: "2026-08-26.dahlia" });
}

/** Plan interval in Spanish. */
export const PLAN_LABEL_ES: Record<PlanInterval, string> = { monthly: "mensual", yearly: "anual" };

/** Doctor's billing state as shown in the app. */
export type BillingStatus = {
  mode: BillingMode;
  doctorId: string;
  subscriptionStatus: string;
  /** Plan interval (monthly/yearly) while a plan is on file; null without a plan. */
  plan: PlanInterval | null;
  /** Price of the plan on file, in DOP (500 monthly / 5400 yearly); null without a plan. */
  planAmountDop: number | null;
  /** Next renewal (end of current period) when known; null otherwise (and while canceling). */
  subscriptionRenewsAt: string | null;
  /** Doctor canceled: stays active (and public) until subscriptionEndsAt, no more charges. */
  subscriptionCancelAtPeriodEnd: boolean;
  /** End of the period already paid, only while cancel-pending; null otherwise. */
  subscriptionEndsAt: string | null;
  /** Renewal payment failed: profile stays public until this date (then inactive). */
  paymentGraceUntil: string | null;
  /** Whether the public can see the profile right now (search, profile URL, booking). */
  publiclyVisible: boolean;
  isBoosted: boolean;
  boostExpiresAt: string | null;
  verificationStatus: string;
  licenseVerifiedUntil: string | null;
  /** Free plan for now (services/freeMode.ts): no payments; public once verified. */
  freeMode: boolean;
};

/** When a boost bought now ends. */
export function computeBoostExpiry(from: Date = new Date()): Date {
  return new Date(from.getTime() + BOOST_DURATION_MS);
}

/** Plan on file for a doctor. Active doctors without a recorded plan count as monthly. */
function getDoctorPlan(doctorId: string): PlanInterval | null {
  const doc = getDoctor(doctorId);
  if (!doc) return null;
  const rec = getSubscriptionRecord(doctorId);
  if (rec.plan) return rec.plan;
  return doc.subscriptionStatus === "active" || doc.subscriptionStatus === "past_due"
    ? "monthly"
    : null;
}

/** Billing state of a doctor. */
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
  const plan = getDoctorPlan(doctorId);
  return {
    mode: getBillingMode(),
    doctorId,
    subscriptionStatus: doc.subscriptionStatus,
    plan,
    planAmountDop: plan ? PLAN_AMOUNT_DOP[plan] : null,
    subscriptionRenewsAt: active && !canceling ? record.renewsAt ?? null : null,
    subscriptionCancelAtPeriodEnd: canceling,
    subscriptionEndsAt: canceling ? record.renewsAt ?? null : null,
    paymentGraceUntil:
      doc.subscriptionStatus === "past_due" ? getPaymentGraceUntil(doctorId) : null,
    publiclyVisible: isPubliclyListedAt(doc, now),
    isBoosted: isBoostActive(doc.isBoosted, boostExpiresAt, now),
    boostExpiresAt,
    verificationStatus: doc.verificationStatus ?? "none",
    licenseVerifiedUntil: doc.licenseVerifiedUntil ?? null,
    freeMode: isFreeMode(),
  };
}

/** Admin view of a doctor's plan (item 20): plan, status, renewal date, verification. */
type AdminPlanInfo = {
  plan: PlanInterval | null;
  planAmountDop: number | null;
  subscriptionRenewsAt: string | null;
  subscriptionCancelAtPeriodEnd: boolean;
  subscriptionEndsAt: string | null;
  paymentGraceUntil: string | null;
  publiclyVisible: boolean;
};

/** Plan details for the admin. */
export function getAdminPlanInfo(doctorId: string, now: Date = new Date()): AdminPlanInfo {
  const st = getDoctorBillingStatus(doctorId, now);
  return {
    plan: st?.plan ?? null,
    planAmountDop: st?.planAmountDop ?? null,
    subscriptionRenewsAt: st?.subscriptionRenewsAt ?? null,
    subscriptionCancelAtPeriodEnd: st?.subscriptionCancelAtPeriodEnd ?? false,
    subscriptionEndsAt: st?.subscriptionEndsAt ?? null,
    paymentGraceUntil: st?.paymentGraceUntil ?? null,
    publiclyVisible: st?.publiclyVisible ?? false,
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

/** Same day next year (Feb 29 → Feb 28), for fake yearly renewals. */
function addOneYear(from: Date): Date {
  const d = new Date(from.getTime());
  const day = d.getUTCDate();
  const month = d.getUTCMonth();
  d.setUTCDate(1);
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), month + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

/** End of one plan period. */
function addPlanPeriod(from: Date, plan: PlanInterval): Date {
  return plan === "yearly" ? addOneYear(from) : addOneMonth(from);
}

/** Doctor by id (throws when missing). */
export function requireDoctor(doctorId: string) {
  const doc = getDoctor(doctorId);
  if (!doc) throw Object.assign(new Error("Doctor not found"), { code: "DOCTOR_NOT_FOUND" });
  return doc;
}

/** Parse the plan interval from a request. Missing → monthly (older clients). */
export function parsePlan(raw: unknown): PlanInterval {
  if (raw === undefined || raw === null || raw === "") return "monthly";
  const v = String(raw).trim().toLowerCase();
  if (isPlanInterval(v)) return v;
  throw Object.assign(new Error('plan must be "monthly" or "yearly"'), { code: "INVALID_PLAN" });
}

/** Throws BillingConflictError (409) while the plan is active. */
export function assertCanSubscribe(doctorId: string) {
  if (isFreeMode()) throw freeModeConflict();
  const doc = requireDoctor(doctorId);
  assertNoConflict(
    subscriptionConflict(doc, getSubscriptionRecord(doctorId).renewsAt ?? null)
  );
  return doc;
}

/** Throws BillingConflictError (409) without an active plan or while a boost is active. */
export function assertCanBoost(doctorId: string, now: Date = new Date()) {
  if (isFreeMode()) throw freeModeConflict();
  const doc = requireDoctor(doctorId);
  assertNoConflict(planRequiredConflict(doc));
  assertNoConflict(boostConflict(doc, now));
  return doc;
}

/** Exequátur submission. */
export type ExequaturInput = { exequaturNumber?: unknown; specialtyId?: unknown };

/** True when paying the plan (or resubmitting) should send the exequátur for review. */
function verificationNeedsSubmission(
  doc: Pick<DoctorProfile, "verificationStatus" | "licenseVerifiedUntil">,
  now: Date = new Date()
): boolean {
  if (doc.verificationStatus === "pending") return false;
  return !isVerificationCurrent(doc, now);
}

/**
 * The exequátur to send with the plan. Required (from the body or already on the
 * profile) unless the verification is already pending or current.
 * Returns null when nothing needs submitting.
 */
export function resolvePlanExequatur(
  doc: DoctorProfile,
  input: ExequaturInput = {},
  now: Date = new Date()
): { exequaturNumber: string; specialtyId: string } | null {
  if (!verificationNeedsSubmission(doc, now)) return null;
  const exequaturNumber = String(input.exequaturNumber ?? doc.exequaturNumber ?? "").trim();
  const specialtyId = String(
    input.specialtyId || doc.exequaturSpecialtyId || doc.specialtyId || ""
  ).trim();
  if (!exequaturNumber || !specialtyId) {
    throw Object.assign(
      new Error(
        "Escribe tu número de exequátur: el plan incluye su verificación. / Enter your exequátur number: the plan includes its verification."
      ),
      { code: "MISSING_FIELDS" }
    );
  }
  if (exequaturNumber.length > 40) {
    throw Object.assign(new Error("exequaturNumber is too long"), { code: "MISSING_FIELDS" });
  }
  if (!specialties.some((s) => s.id === specialtyId)) {
    throw Object.assign(new Error("Invalid specialtyId"), { code: "INVALID_SPECIALTY" });
  }
  return { exequaturNumber, specialtyId };
}

/** Put the exequátur in the admin review queue (pending) — included in the plan. */
export function submitVerification(
  doc: DoctorProfile,
  exequatur: { exequaturNumber: string; specialtyId: string },
  source: string
): void {
  doc.exequaturNumber = exequatur.exequaturNumber;
  doc.exequaturSpecialtyId = exequatur.specialtyId;
  doc.verificationStatus = "pending";
  logPaymentEvent({
    doctorId: doc.id,
    type: "verification.submitted",
    payload: {
      source,
      includedInPlan: true,
      exequaturNumber: exequatur.exequaturNumber,
      specialtyId: exequatur.specialtyId,
      verificationStatus: "pending",
    },
  });
}

/** Plan paid (fake or Stripe): active, public, plan recorded, grace cleared. */
export function activatePlan(
  doc: DoctorProfile,
  plan: PlanInterval,
  record: { renewsAt: string | null; stripeSubscriptionId?: string | null },
  exequatur: { exequaturNumber: string; specialtyId: string } | null,
  source: string
): void {
  doc.subscriptionStatus = "active";
  doc.active = true;
  setPaymentGraceUntil(doc.id, null);
  const existing = getSubscriptionRecord(doc.id);
  setSubscriptionRecord(doc.id, {
    plan,
    renewsAt: record.renewsAt ?? existing.renewsAt ?? null,
    stripeSubscriptionId:
      record.stripeSubscriptionId === undefined
        ? existing.stripeSubscriptionId ?? null
        : record.stripeSubscriptionId,
    cancelAtPeriodEnd: false,
    cancelRequestedAt: null,
    paymentFailedAt: null,
  });
  // Re-check at activation time: the verification may have changed since checkout.
  if (exequatur && verificationNeedsSubmission(doc)) submitVerification(doc, exequatur, source);
}

/** Fake: immediately activate the plan (renews in one month / one year). */
export function fakeSubscribe(
  doctorId: string,
  planInput: PlanInterval | unknown = "monthly",
  exequaturInput: ExequaturInput = {},
  now: Date = new Date()
) {
  const plan = parsePlan(planInput);
  const doc = assertCanSubscribe(doctorId);
  const exequatur = resolvePlanExequatur(doc, exequaturInput, now);
  const renewsAt = addPlanPeriod(now, plan).toISOString();
  activatePlan(doc, plan, { renewsAt }, exequatur, "fake.subscribe");
  logPaymentEvent({
    doctorId,
    type: "fake.subscribe",
    payload: {
      subscriptionStatus: "active",
      plan,
      renewsAt,
      amount: PLAN_AMOUNT_DOP[plan],
      currency: "DOP",
      includesVerification: true,
    },
  });
  return getDoctorBillingStatus(doctorId, now)!;
}

/** Fake: charge RD$500 and enable boost for 3 days (72h). */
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
  return getDoctorBillingStatus(doctorId, now)!;
}

/** Amount as RD$ text. */
export function fmtDop(n: number): string {
  return n.toLocaleString("en-US");
}

/**
 * Shown above the Stripe Checkout pay button: the plan renews by itself every
 * month/year until the doctor cancels it, and includes the exequátur verification.
 * Checkout's locale is picked by Stripe, so the message is bilingual (Spanish first).
 */
export function planCheckoutSubmitMessage(plan: PlanInterval): string {
  const amount = fmtDop(PLAN_AMOUNT_DOP[plan]);
  const es = plan === "yearly" ? "cada año" : "cada mes";
  const en = plan === "yearly" ? "every year" : "every month";
  return (
    `Plan ${PLAN_LABEL_ES[plan]} de RD$${amount}: se renueva automáticamente ${es} hasta que lo canceles. ` +
    `Incluye la verificación de tu exequátur. Puedes cancelarlo cuando quieras desde tu Área de médico en DoctoresRD. / ` +
    `RD$${amount} ${plan === "yearly" ? "yearly" : "monthly"} plan: renews automatically ${en} until you cancel it. ` +
    `Includes your exequátur verification. You can cancel anytime from your Doctor Area on DoctoresRD.`
  );
}

/** Monthly-plan message (kept as a constant for older callers/tests). */
export const SUBSCRIBE_CHECKOUT_SUBMIT_MESSAGE = planCheckoutSubmitMessage("monthly");

/** Boost is a one-time payment for 3 days; it never renews. */
export const BOOST_CHECKOUT_SUBMIT_MESSAGE =
  `Pago único de RD$${fmtDop(BOOST_AMOUNT_DOP)}, no se renueva: tu perfil queda destacado por 3 días (${BOOST_DURATION_HOURS} horas). / ` +
  `One-time payment of RD$${fmtDop(BOOST_AMOUNT_DOP)}, does not renew: your profile is boosted for 3 days (${BOOST_DURATION_HOURS} hours).`;
