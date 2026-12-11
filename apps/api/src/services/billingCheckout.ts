/** Split out of billing.ts (pure refactor, no behavior change). Checkout Session params, Stripe Price resolution and checkout starts. */
import Stripe from "stripe";
import { BOOST_AMOUNT_DOP, BOOST_STRIPE_LOOKUP_KEY, PLAN_AMOUNT_DOP, PLAN_STRIPE_LOOKUP_KEYS, PLAN_YEARLY_DISCOUNT_PERCENT, FACILITY_PLAN_STRIPE_LOOKUP_KEYS, LAB_PLAN_MONTHLY_AMOUNT_DOP_DEFAULT, PHARMACY_PLAN_MONTHLY_AMOUNT_DOP, type PlanInterval } from "@doctoresrd/shared";
import { logPaymentEvent } from "../data/billingStore";
import { BOOST_CHECKOUT_SUBMIT_MESSAGE, PLAN_LABEL_ES, assertCanBoost, assertCanSubscribe, fakeBoost, fakeSubscribe, fmtDop, getBillingMode, getStripe, parsePlan, planCheckoutSubmitMessage, resolvePlanExequatur, type BillingStatus, type ExequaturInput } from "./billing";
import { stripeError } from "./billingSubscription";

type CheckoutParamsInput = {
  priceId: string;
  successUrl: string;
  cancelUrl: string;
  doctorId: string;
  email?: string | null;
};

/** Stripe checkout parameters for a subscription. */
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

/** Stripe checkout parameters for a boost. */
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
type PriceKind = PlanInterval | "boost" | "pharmacy_monthly" | "lab_monthly";

/** EMR phase 1: facility plan prices (env-overridable; read at startup). */
function facilityAmountAtStartup(name: string, fallback: number): number {
  const n = Number(process.env[name]?.trim());
  return Number.isInteger(n) && n > 0 && n < 1_000_000 ? n : fallback;
}
const PHARMACY_AMOUNT_AT_STARTUP = facilityAmountAtStartup("PHARMACY_PLAN_MONTHLY_AMOUNT_DOP", PHARMACY_PLAN_MONTHLY_AMOUNT_DOP);
const LAB_AMOUNT_AT_STARTUP = facilityAmountAtStartup("LAB_PLAN_MONTHLY_AMOUNT_DOP", LAB_PLAN_MONTHLY_AMOUNT_DOP_DEFAULT);

/** Stripe prices by kind (looked up or created by lookup key). */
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

type CheckoutResult =
  | { mode: "fake"; status: BillingStatus; message: string }
  | { mode: "stripe"; checkoutUrl: string; sessionId: string };

/** Stripe client (throws when not configured). */
function requireStripe(): Stripe {
  const stripe = getStripe();
  if (!stripe) {
    throw Object.assign(new Error("Stripe not configured: set STRIPE_SECRET_KEY"), {
      code: "STRIPE_NOT_CONFIGURED",
    });
  }
  return stripe;
}

/** Stripe price id for a kind. */
async function priceIdOrThrow(stripe: Stripe, kind: PriceKind): Promise<string> {
  try {
    return await resolveStripePriceId(stripe.prices, kind);
  } catch (err) {
    if ((err as { code?: string }).code === "STRIPE_NOT_CONFIGURED") throw err;
    throw stripeError(err);
  }
}

/** Starts a subscription checkout. */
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

/** Starts a boost checkout. */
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
