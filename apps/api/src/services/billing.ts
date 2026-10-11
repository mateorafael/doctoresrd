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
import {
  BOOST_AMOUNT_DOP,
  BOOST_DURATION_HOURS,
  BOOST_DURATION_MS,
  BOOST_STRIPE_LOOKUP_KEY,
  PLAN_AMOUNT_DOP,
  PLAN_PAYMENT_GRACE_DAYS,
  PLAN_STRIPE_LOOKUP_KEYS,
  PLAN_YEARLY_DISCOUNT_PERCENT,
  isPlanInterval,
  FACILITY_PLAN_STRIPE_LOOKUP_KEYS,
  LAB_PLAN_MONTHLY_AMOUNT_DOP_DEFAULT,
  PHARMACY_PLAN_MONTHLY_AMOUNT_DOP,
  type PlanInterval,
} from "@doctoresrd/shared";
import { getDoctor, isPubliclyListedAt, specialties } from "../data/fake";
import type { DoctorProfile } from "@doctoresrd/shared";
import {
  findDoctorIdByStripeSubscription,
  getSubscriptionRecord,
  hasProcessedStripeKey,
  logPaymentEvent,
  markStripeKeyProcessed,
  setSubscriptionRecord,
} from "../data/billingStore";
import { getPaymentGraceUntil, setPaymentGraceUntil } from "../data/planGrace";
import { isBoostActive } from "./boostFairness";
import {
  assertNoConflict,
  boostConflict,
  BillingConflictError,
  cancelSubscriptionConflict,
  hasExequatur,
  isVerificationCurrent,
  planRequiredConflict,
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
import { moduleLogger } from "../observability/logger";
import { applyFacilityStripeEvent, facilityForStripeEvent } from "./facilityBilling";
import { freeModeConflict, isFreeMode } from "./freeMode";

const log = moduleLogger("billing");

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

export const PLAN_LABEL_ES: Record<PlanInterval, string> = { monthly: "mensual", yearly: "anual" };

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

export function computeBoostExpiry(from: Date = new Date()): Date {
  return new Date(from.getTime() + BOOST_DURATION_MS);
}

/** Plan on file for a doctor. Active doctors without a recorded plan count as monthly. */
export function getDoctorPlan(doctorId: string): PlanInterval | null {
  const doc = getDoctor(doctorId);
  if (!doc) return null;
  const rec = getSubscriptionRecord(doctorId);
  if (rec.plan) return rec.plan;
  return doc.subscriptionStatus === "active" || doc.subscriptionStatus === "past_due"
    ? "monthly"
    : null;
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
export type AdminPlanInfo = {
  plan: PlanInterval | null;
  planAmountDop: number | null;
  subscriptionRenewsAt: string | null;
  subscriptionCancelAtPeriodEnd: boolean;
  subscriptionEndsAt: string | null;
  paymentGraceUntil: string | null;
  publiclyVisible: boolean;
};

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
export function addOneYear(from: Date): Date {
  const d = new Date(from.getTime());
  const day = d.getUTCDate();
  const month = d.getUTCMonth();
  d.setUTCDate(1);
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), month + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

export function addPlanPeriod(from: Date, plan: PlanInterval): Date {
  return plan === "yearly" ? addOneYear(from) : addOneMonth(from);
}

function requireDoctor(doctorId: string) {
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

export type ExequaturInput = { exequaturNumber?: unknown; specialtyId?: unknown };

/** True when paying the plan (or resubmitting) should send the exequátur for review. */
export function verificationNeedsSubmission(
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
function submitVerification(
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
function activatePlan(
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

function fmtDop(n: number): string {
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

type CheckoutParamsInput = {
  priceId: string;
  successUrl: string;
  cancelUrl: string;
  doctorId: string;
  email?: string | null;
};

export function buildSubscribeCheckoutParams(
  input: CheckoutParamsInput & {
    plan?: PlanInterval;
    exequatur?: { exequaturNumber: string; specialtyId: string } | null;
  }
): Stripe.Checkout.SessionCreateParams {
  const plan = input.plan ?? "monthly";
  const metadata: Record<string, string> = { doctorId: input.doctorId, kind: "subscribe", plan };
  if (input.exequatur) {
    metadata.exequaturNumber = input.exequatur.exequaturNumber;
    metadata.exequaturSpecialtyId = input.exequatur.specialtyId;
  }
  return {
    mode: "subscription",
    line_items: [{ price: input.priceId, quantity: 1 }],
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    client_reference_id: input.doctorId,
    customer_email: input.email ?? undefined,
    metadata,
    // Lets invoice.* / customer.subscription.* events find the doctor and the plan.
    subscription_data: { metadata: { doctorId: input.doctorId, plan } },
    custom_text: { submit: { message: planCheckoutSubmitMessage(plan) } },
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

/** What each Stripe Price must be (see README "Stripe live mode"). */
export type PriceKind = PlanInterval | "boost" | "pharmacy_monthly" | "lab_monthly";

/** EMR phase 1: facility plan prices (env-overridable; read at startup). */
function facilityAmountAtStartup(name: string, fallback: number): number {
  const n = Number(process.env[name]?.trim());
  return Number.isInteger(n) && n > 0 && n < 1_000_000 ? n : fallback;
}
const PHARMACY_AMOUNT_AT_STARTUP = facilityAmountAtStartup("PHARMACY_PLAN_MONTHLY_AMOUNT_DOP", PHARMACY_PLAN_MONTHLY_AMOUNT_DOP);
const LAB_AMOUNT_AT_STARTUP = facilityAmountAtStartup("LAB_PLAN_MONTHLY_AMOUNT_DOP", LAB_PLAN_MONTHLY_AMOUNT_DOP_DEFAULT);

export const STRIPE_PRICE_SPECS: Record<
  PriceKind,
  {
    envVar: string;
    lookupKey: string;
    unitAmountCentavos: number;
    interval: "month" | "year" | null;
    productName: string;
  }
> = {
  monthly: {
    envVar: "STRIPE_PRICE_PLAN_MONTHLY",
    lookupKey: PLAN_STRIPE_LOOKUP_KEYS.monthly,
    unitAmountCentavos: PLAN_AMOUNT_DOP.monthly * 100,
    interval: "month",
    productName: "Plan DoctoresRD (mensual) — incluye verificación de exequátur",
  },
  yearly: {
    envVar: "STRIPE_PRICE_PLAN_YEARLY",
    lookupKey: PLAN_STRIPE_LOOKUP_KEYS.yearly,
    unitAmountCentavos: PLAN_AMOUNT_DOP.yearly * 100,
    interval: "year",
    productName: `Plan DoctoresRD (anual, ${PLAN_YEARLY_DISCOUNT_PERCENT}% de descuento) — incluye verificación de exequátur`,
  },
  boost: {
    envVar: "STRIPE_PRICE_BOOST_3D",
    lookupKey: BOOST_STRIPE_LOOKUP_KEY,
    unitAmountCentavos: BOOST_AMOUNT_DOP * 100,
    interval: null,
    productName: "Impulso DoctoresRD — 3 días (pago único)",
  },
  pharmacy_monthly: {
    envVar: "STRIPE_PRICE_PHARMACY_MONTHLY",
    // Amount in the key: a price change creates a new Price instead of reusing the old one.
    lookupKey:
      PHARMACY_AMOUNT_AT_STARTUP === PHARMACY_PLAN_MONTHLY_AMOUNT_DOP
        ? FACILITY_PLAN_STRIPE_LOOKUP_KEYS.pharmacy
        : `pharmacy_plan_monthly_dop_${PHARMACY_AMOUNT_AT_STARTUP}`,
    unitAmountCentavos: PHARMACY_AMOUNT_AT_STARTUP * 100,
    interval: "month",
    productName: "Plan Farmacia DoctoresRD (mensual, por sucursal)",
  },
  lab_monthly: {
    envVar: "STRIPE_PRICE_LAB_MONTHLY",
    lookupKey: `${FACILITY_PLAN_STRIPE_LOOKUP_KEYS.laboratory}_${LAB_AMOUNT_AT_STARTUP}`,
    unitAmountCentavos: LAB_AMOUNT_AT_STARTUP * 100,
    interval: "month",
    productName: "Plan Laboratorio DoctoresRD (mensual, por sucursal)",
  },
};

const priceIdCache = new Map<PriceKind, string>();

/** Test helper. */
export function resetPriceCacheForTests(): void {
  priceIdCache.clear();
}

type StripePricesApi = Pick<Stripe["prices"], "list" | "create">;

/**
 * Stripe Price id for the plan/boost: the env var when set, else the active Price with
 * the lookup_key, else (unless STRIPE_AUTO_CREATE_PRICES=false) create it in DOP.
 */
export async function resolveStripePriceId(
  prices: StripePricesApi,
  kind: PriceKind
): Promise<string> {
  const spec = STRIPE_PRICE_SPECS[kind];
  const fromEnv = process.env[spec.envVar]?.trim();
  if (fromEnv) return fromEnv;
  const cached = priceIdCache.get(kind);
  if (cached) return cached;

  const found = await prices.list({ lookup_keys: [spec.lookupKey], active: true, limit: 1 });
  let id = found.data[0]?.id;
  if (!id) {
    if (process.env.STRIPE_AUTO_CREATE_PRICES?.trim().toLowerCase() === "false") {
      throw Object.assign(
        new Error(
          `Stripe price not configured: set ${spec.envVar} or create a Price with lookup_key ${spec.lookupKey}`
        ),
        { code: "STRIPE_NOT_CONFIGURED" }
      );
    }
    const created = await prices.create({
      currency: "dop",
      unit_amount: spec.unitAmountCentavos,
      lookup_key: spec.lookupKey,
      product_data: { name: spec.productName },
      ...(spec.interval ? { recurring: { interval: spec.interval } } : {}),
    });
    id = created.id;
  }
  priceIdCache.set(kind, id);
  return id;
}

export type CheckoutResult =
  | { mode: "fake"; status: BillingStatus; message: string }
  | { mode: "stripe"; checkoutUrl: string; sessionId: string };

function requireStripe(): Stripe {
  const stripe = getStripe();
  if (!stripe) {
    throw Object.assign(new Error("Stripe not configured: set STRIPE_SECRET_KEY"), {
      code: "STRIPE_NOT_CONFIGURED",
    });
  }
  return stripe;
}

async function priceIdOrThrow(stripe: Stripe, kind: PriceKind): Promise<string> {
  try {
    return await resolveStripePriceId(stripe.prices, kind);
  } catch (err) {
    if ((err as { code?: string }).code === "STRIPE_NOT_CONFIGURED") throw err;
    throw stripeError(err);
  }
}

export async function startSubscribeCheckout(
  doctorId: string,
  successUrl: string,
  cancelUrl: string,
  input: { plan?: unknown } & ExequaturInput = {}
): Promise<CheckoutResult> {
  const plan = parsePlan(input.plan);
  const doc = assertCanSubscribe(doctorId);
  const exequatur = resolvePlanExequatur(doc, input);
  const mode = getBillingMode();
  if (mode === "fake") {
    const status = fakeSubscribe(doctorId, plan, input);
    return {
      mode: "fake",
      status,
      message:
        `Modo de prueba: plan ${PLAN_LABEL_ES[plan]} de RD$${fmtDop(PLAN_AMOUNT_DOP[plan])} activado sin cobro real. ` +
        (status.verificationStatus === "pending"
          ? "Tu exequátur quedó en revisión."
          : ""),
    };
  }

  const stripe = requireStripe();
  const priceId = await priceIdOrThrow(stripe, plan);
  let session: Awaited<ReturnType<Stripe["checkout"]["sessions"]["create"]>>;
  try {
    session = await stripe.checkout.sessions.create(
      buildSubscribeCheckoutParams({
        priceId,
        successUrl,
        cancelUrl,
        doctorId,
        email: doc.email,
        plan,
        exequatur,
      })
    );
  } catch (err) {
    throw stripeError(err);
  }

  logPaymentEvent({
    doctorId,
    type: "checkout.session.created",
    stripeEventId: session.id,
    payload: { kind: "subscribe", plan, url: session.url },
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
      message: `Modo de prueba: impulso de RD$${fmtDop(BOOST_AMOUNT_DOP)} (pago único, no se renueva) activado por 3 días sin cobro real.`,
    };
  }

  const stripe = requireStripe();
  const priceId = await priceIdOrThrow(stripe, "boost");
  let session: Awaited<ReturnType<Stripe["checkout"]["sessions"]["create"]>>;
  try {
    session = await stripe.checkout.sessions.create(
      buildBoostCheckoutParams({ priceId, successUrl, cancelUrl, doctorId, email: doc.email })
    );
  } catch (err) {
    throw stripeError(err);
  }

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
    log.warn({ err: { message: err instanceof Error ? err.message : String(err) } }, "could not read subscription period");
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
export function applyInvoicePaymentFailed(invoice: InvoiceLike, now: Date = new Date()): void {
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
export function startPaymentGrace(doctorId: string, now: Date = new Date()): void {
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

/**
 * (Re)submit the exequátur for admin review (item 20). Free: verification is included
 * in the plan, so this needs an active plan and is only allowed when the verification
 * is none / rejected / lapsed. Pending (in review) or verified → 409.
 */
export function resubmitVerification(
  doctorId: string,
  input: ExequaturInput,
  now: Date = new Date()
) {
  const doc = requireDoctor(doctorId);
  // Verified (e.g. admin-approved "Sin exequátur") but no number on file: just record
  // the number. Stays verified and published — no new review, no unpublishing.
  if (isVerificationCurrent(doc, now) && !hasExequatur(doc)) {
    const exequaturNumber = String(input.exequaturNumber ?? "").trim();
    const specialtyId = String(input.specialtyId || doc.exequaturSpecialtyId || doc.specialtyId || "").trim();
    if (!exequaturNumber) {
      throw Object.assign(new Error("Escribe tu número de exequátur. / Enter your exequátur number."), {
        code: "MISSING_FIELDS",
      });
    }
    if (exequaturNumber.length > 40) {
      throw Object.assign(new Error("exequaturNumber is too long"), { code: "MISSING_FIELDS" });
    }
    if (specialtyId && !specialties.some((s) => s.id === specialtyId)) {
      throw Object.assign(new Error("Invalid specialtyId"), { code: "INVALID_SPECIALTY" });
    }
    doc.exequaturNumber = exequaturNumber;
    if (specialtyId) doc.exequaturSpecialtyId = specialtyId;
    logPaymentEvent({
      doctorId: doc.id,
      type: "verification.exequatur_added",
      payload: { exequaturNumber, specialtyId: specialtyId || null, verificationStatus: doc.verificationStatus },
    });
    return {
      verificationStatus: doc.verificationStatus,
      exequaturNumber: doc.exequaturNumber ?? null,
      exequaturSpecialtyId: doc.exequaturSpecialtyId ?? null,
      message: "Exequátur guardado. / Exequátur saved.",
    };
  }
  // Free plan: no plan needed to send the exequátur for admin review.
  if (!isFreeMode()) assertNoConflict(planRequiredConflict(doc));
  assertNoConflict(verificationConflict(doc, now));
  const exequatur = resolvePlanExequatur(doc, input, now);
  if (exequatur) submitVerification(doc, exequatur, "resubmit");
  return {
    verificationStatus: doc.verificationStatus,
    exequaturNumber: doc.exequaturNumber ?? null,
    exequaturSpecialtyId: doc.exequaturSpecialtyId ?? null,
    message:
      "Exequátur enviado. Verificación pendiente de aprobación (incluida en tu plan). / Exequátur submitted. Verification pending approval (included in your plan).",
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
