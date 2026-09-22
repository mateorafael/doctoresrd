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
import { logPaymentEvent } from "../data/billingStore";
import { isBoostActive } from "./boostFairness";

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
  isBoosted: boolean;
  boostExpiresAt: string | null;
};

export function computeBoostExpiry(from: Date = new Date()): Date {
  return new Date(from.getTime() + BOOST_DURATION_MS);
}

export function getDoctorBillingStatus(doctorId: string): BillingStatus | null {
  const doc = getDoctor(doctorId);
  if (!doc) return null;
  const boostExpiresAt = doc.boostExpiresAt ?? null;
  return {
    mode: getBillingMode(),
    doctorId,
    subscriptionStatus: doc.subscriptionStatus,
    isBoosted: isBoostActive(doc.isBoosted, boostExpiresAt),
    boostExpiresAt,
  };
}

/** Fake: immediately mark subscription active. */
export function fakeSubscribe(doctorId: string) {
  const doc = getDoctor(doctorId);
  if (!doc) throw Object.assign(new Error("Doctor not found"), { code: "DOCTOR_NOT_FOUND" });
  doc.subscriptionStatus = "active";
  doc.active = true;
  logPaymentEvent({
    doctorId,
    type: "fake.subscribe",
    payload: {
      subscriptionStatus: "active",
      amount: MONTHLY_SUBSCRIPTION_AMOUNT_DOP,
      currency: "DOP",
    },
  });
  return getDoctorBillingStatus(doctorId)!;
}

/** Fake: charge RD$100 and enable boost for 24 hours. */
export function fakeBoost(doctorId: string, now: Date = new Date()) {
  const doc = getDoctor(doctorId);
  if (!doc) throw Object.assign(new Error("Doctor not found"), { code: "DOCTOR_NOT_FOUND" });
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

export type CheckoutResult =
  | { mode: "fake"; status: BillingStatus; message: string }
  | { mode: "stripe"; checkoutUrl: string; sessionId: string };

export async function startSubscribeCheckout(
  doctorId: string,
  successUrl: string,
  cancelUrl: string
): Promise<CheckoutResult> {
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

  const doc = getDoctor(doctorId);
  if (!doc) throw Object.assign(new Error("Doctor not found"), { code: "DOCTOR_NOT_FOUND" });

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: successUrl,
    cancel_url: cancelUrl,
    client_reference_id: doctorId,
    customer_email: doc.email,
    metadata: { doctorId, kind: "subscribe" },
  });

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
  const mode = getBillingMode();
  if (mode === "fake") {
    const status = fakeBoost(doctorId);
    return {
      mode: "fake",
      status,
      message: `Fake boost: RD$${BOOST_AMOUNT_DOP}/día — destacado por 24 horas (sin cargo Stripe).`,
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

  const doc = getDoctor(doctorId);
  if (!doc) throw Object.assign(new Error("Doctor not found"), { code: "DOCTOR_NOT_FOUND" });

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: successUrl,
    cancel_url: cancelUrl,
    client_reference_id: doctorId,
    customer_email: doc.email,
    metadata: { doctorId, kind: "boost" },
  });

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

function applyCheckoutCompleted(session: {
  id?: string;
  client_reference_id?: string | null;
  metadata?: Record<string, string> | null;
}): void {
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

  if (kind === "boost") {
    const expires = computeBoostExpiry();
    doc.isBoosted = true;
    doc.boostExpiresAt = expires.toISOString();
  } else {
    doc.subscriptionStatus = "active";
    doc.active = true;
  }

  logPaymentEvent({
    doctorId,
    type: "checkout.session.completed",
    stripeEventId: session.id ?? null,
    payload: {
      kind,
      subscriptionStatus: doc.subscriptionStatus,
      isBoosted: doc.isBoosted,
      boostExpiresAt: doc.boostExpiresAt ?? null,
      amount: kind === "boost" ? BOOST_AMOUNT_DOP : undefined,
      currency: kind === "boost" ? "DOP" : undefined,
    },
  });
}

/**
 * Verify Stripe signature when STRIPE_WEBHOOK_SECRET is set;
 * otherwise loose-parse JSON (fake / local testing).
 */
export async function handleStripeWebhook(
  rawBody: Buffer | string,
  signature: string | undefined
): Promise<{ received: boolean; mode: BillingMode }> {
  const mode = getBillingMode();
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  const stripe = getStripe();

  let event: { id?: string; type: string; data: { object: Record<string, unknown> } };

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

  logPaymentEvent({
    type: `webhook.${event.type}`,
    stripeEventId: event.id ?? null,
    payload: { type: event.type },
  });

  if (event.type === "checkout.session.completed") {
    applyCheckoutCompleted(
      event.data.object as {
        id?: string;
        client_reference_id?: string | null;
        metadata?: Record<string, string> | null;
      }
    );
  }

  return { received: true, mode };
}


/** Fake: charge RD$500 and set verificationStatus pending (admin must approve). */
export function fakeVerifyExequatur(
  doctorId: string,
  input: { exequaturNumber: string; specialtyId: string }
) {
  const doc = getDoctor(doctorId);
  if (!doc) throw Object.assign(new Error("Doctor not found"), { code: "DOCTOR_NOT_FOUND" });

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
  if (doc.verificationStatus === "pending") {
    throw Object.assign(new Error("Verification already pending"), {
      code: "ALREADY_PENDING",
    });
  }
  if (
    doc.verificationStatus === "verified" &&
    doc.licenseVerifiedUntil &&
    new Date(doc.licenseVerifiedUntil) > new Date()
  ) {
    throw Object.assign(new Error("Already verified"), { code: "ALREADY_VERIFIED" });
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
