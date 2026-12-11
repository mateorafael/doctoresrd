/**
 * Doctor subscription: status, history, subscribe and profile boost.
 */
import { Router, type Request, type Response } from "express";
import { requireDoctorAuth } from "../middleware/auth";
import {
  PLAN_AMOUNT_DOP,
  PLAN_MONTHLY_AMOUNT_DOP,
  PLAN_YEARLY_DISCOUNT_PERCENT,
  BOOST_AMOUNT_DOP,
  BOOST_DURATION_HOURS,
} from "@doctoresrd/shared";
import {
  cancelSubscription,
  getDoctorBillingStatus,
  handleStripeWebhook,
  reactivateSubscription,
  resubmitVerification,
  startBoostCheckout,
  startSubscribeCheckout,
} from "../services/billing";
import { paymentEvents } from "../data/billingStore";
import { isBillingConflictError } from "../services/billingGuards";
import { getAllowedCorsOrigins, getPrimaryFrontendUrl } from "../config/origins";

/**
 * Checkout success/cancel URL from the client: kept only when it points at one of
 * our own web origins (no open redirect through Stripe Checkout); else the default.
 */
export function safeReturnUrl(raw: unknown, fallback: string): string {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 2000) return fallback;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return fallback;
    if (u.username || u.password) return fallback;
    const allowed = new Set([getPrimaryFrontendUrl(), ...getAllowedCorsOrigins()].map((o) => {
      try {
        return new URL(o).origin;
      } catch {
        return "";
      }
    }));
    return allowed.has(u.origin) ? u.toString() : fallback;
  } catch {
    return fallback;
  }
}
import { recordEvent } from "../observability/events";
import { isFreeMode } from "../services/freeMode";
import { getPricingConfig, getRateSource } from "../services/pricingConfig";
import { HP_ANNUAL_ENABLED, HP_AUXILIAR_ANNUAL_CENTS, HP_AUXILIAR_MONTHLY_CENTS, HP_DOCTOR_ANNUAL_CENTS, HP_DOCTOR_MONTHLY_CENTS, ITBIS_RATE, PRICE_AUXILIAR_USD, PRICE_DOCTOR_USD } from "@doctoresrd/shared";
import { billingProvider, displayedProvider } from "../services/billingProvider";

/** Doctor billing routes. */
export const billingRouter = Router();

/** Map billing errors to HTTP. Already-paid conflicts are 409 with the current state. */
function sendBillingError(
  res: Response,
  err: unknown,
  fallback: { message: string; code: string },
  badRequestCodes: string[] = []
): void {
  if (isBillingConflictError(err)) {
    res.status(409).json({ error: err.message, code: err.code, ...err.details });
    return;
  }
  if ((err as { code?: string }).code === "FREE_MODE") {
    res.status(409).json({ error: (err as Error).message, code: "FREE_MODE" });
    return;
  }
  const code = (err as { code?: string }).code;
  const message = err instanceof Error ? err.message : fallback.message;
  const status =
    code === "DOCTOR_NOT_FOUND"
      ? 404
      : code === "STRIPE_NOT_CONFIGURED"
        ? 503
        : code && badRequestCodes.includes(code)
          ? 400
          : 500;
  res.status(status).json({ error: message, code: code ?? fallback.code });
}

/** Subscription status. */
billingRouter.get("/status", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const status = getDoctorBillingStatus(doctorId);
  if (!status) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }
  res.json(status);
});

/** Billing history. */
billingRouter.get("/events", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  res.json(paymentEvents.filter((e) => e.doctorId === doctorId));
});

/** Starts a subscription. */
billingRouter.post("/subscribe", requireDoctorAuth, async (req, res) => {
  const doctorId = req.auth!.sub;
  const successUrl = safeReturnUrl(req.body?.successUrl, `${getPrimaryFrontendUrl()}/doctor?billing=success`);
  const cancelUrl = safeReturnUrl(req.body?.cancelUrl, `${getPrimaryFrontendUrl()}/doctor?billing=cancel`);

  try {
    const result = await startSubscribeCheckout(doctorId, successUrl, cancelUrl, {
      plan: req.body?.plan,
      exequaturNumber: req.body?.exequaturNumber,
      specialtyId: req.body?.specialtyId,
    });
    res.json(result);
  } catch (err) {
    sendBillingError(
      res,
      err,
      { message: "Subscribe failed", code: "BILLING_ERROR" },
      ["INVALID_PLAN", "MISSING_FIELDS", "INVALID_SPECIALTY"]
    );
  }
});

/**
 * Precios públicos de /precios. billingMode = pasarela activa ("handypay" | "azul" | null); displayProvider = la que
 * muestra la interfaz (HandyPay salvo BILLING_MODE=azul). HandyPay: US$ fijos con ITBIS incluido (centavos).
 * AZUL (latente): tasa USD→DOP con su fecha.
 */
billingRouter.get("/pricing", (_req, res) => {
  const cfg = getPricingConfig();
  const rateSource = getRateSource();
  res.set("Cache-Control", "public, max-age=300");
  res.json({
    ...cfg, rateSource, rateSet: rateSource !== "default", currency: "DOP", itbisRate: ITBIS_RATE, doctorUsd: PRICE_DOCTOR_USD, auxiliarUsd: PRICE_AUXILIAR_USD, freeMode: isFreeMode(),
    billingMode: billingProvider(), displayProvider: displayedProvider(),
    handypay: {
      currency: "USD", itbisIncluded: true, annualEnabled: HP_ANNUAL_ENABLED,
      doctor: { monthlyCents: HP_DOCTOR_MONTHLY_CENTS, annualCents: HP_ANNUAL_ENABLED ? HP_DOCTOR_ANNUAL_CENTS : null },
      auxiliar: { monthlyCents: HP_AUXILIAR_MONTHLY_CENTS, annualCents: HP_ANNUAL_ENABLED ? HP_AUXILIAR_ANNUAL_CENTS : null },
    },
  });
});

/** Public price list (item 20) so clients never hard-code a stale price. */
billingRouter.get("/plans", (_req, res) => {
  res.json({
    currency: "DOP",
    freeMode: isFreeMode(),
    plans: {
      monthly: { amount: PLAN_AMOUNT_DOP.monthly, interval: "month" },
      yearly: {
        amount: PLAN_AMOUNT_DOP.yearly,
        interval: "year",
        fullPrice: PLAN_MONTHLY_AMOUNT_DOP * 12,
        discountPercent: PLAN_YEARLY_DISCOUNT_PERCENT,
      },
    },
    includesVerification: true,
    boost: { amount: BOOST_AMOUNT_DOP, durationHours: BOOST_DURATION_HOURS, oneTime: true },
  });
});

/** Buys a profile boost. */
billingRouter.post("/boost", requireDoctorAuth, async (req, res) => {
  const doctorId = req.auth!.sub;
  const successUrl = safeReturnUrl(req.body?.successUrl, `${getPrimaryFrontendUrl()}/doctor?billing=boost-success`);
  const cancelUrl = safeReturnUrl(req.body?.cancelUrl, `${getPrimaryFrontendUrl()}/doctor?billing=cancel`);

  try {
    const result = await startBoostCheckout(doctorId, successUrl, cancelUrl);
    res.json(result);
  } catch (err) {
    sendBillingError(res, err, { message: "Boost failed", code: "BILLING_ERROR" });
  }
});

/**
 * Only the owning doctor can change their subscription. The doctor always comes from
 * the token; a body/query doctorId naming someone else is refused with 403.
 */
function forbidOtherDoctor(req: Request, res: Response): boolean {
  const claimed = (req.body?.doctorId ?? req.query?.doctorId) as unknown;
  if (claimed !== undefined && claimed !== null && String(claimed) !== req.auth!.sub) {
    res.status(403).json({
      error:
        "Solo el médico dueño puede cambiar esta suscripción. / Only the owning doctor can change this subscription.",
      code: "FORBIDDEN",
    });
    return true;
  }
  return false;
}

/**
 * POST /billing/subscription/cancel
 * Doctor auth. Cancel at period end: no more charges, stays active/public until the
 * end of the paid period, then lapses to canceled (profile hidden).
 * 409 SUBSCRIPTION_NOT_ACTIVE | SUBSCRIPTION_ALREADY_CANCELED | NO_STRIPE_SUBSCRIPTION.
 */
billingRouter.post("/subscription/cancel", requireDoctorAuth, async (req, res) => {
  if (forbidOtherDoctor(req, res)) return;
  try {
    res.json(await cancelSubscription(req.auth!.sub));
  } catch (err) {
    sendBillingError(res, err, { message: "Cancel failed", code: "BILLING_ERROR" });
  }
});

/**
 * POST /billing/subscription/reactivate
 * Doctor auth. Undo a cancel before the paid period ends.
 * 409 SUBSCRIPTION_NOT_CANCELED | SUBSCRIPTION_NOT_ACTIVE (lapsed: subscribe again).
 */
billingRouter.post("/subscription/reactivate", requireDoctorAuth, async (req, res) => {
  if (forbidOtherDoctor(req, res)) return;
  try {
    res.json(await reactivateSubscription(req.auth!.sub));
  } catch (err) {
    sendBillingError(res, err, { message: "Reactivate failed", code: "BILLING_ERROR" });
  }
});

/**
 * POST /billing/verification
 * Doctor auth. Body: { exequaturNumber, specialtyId }. Free (item 20): the exequátur
 * verification is included in the plan. Needs an active plan (409 PLAN_REQUIRED);
 * 409 VERIFICATION_ALREADY_PENDING / ALREADY_VERIFIED.
 */
billingRouter.post("/verification", requireDoctorAuth, (req, res) => {
  try {
    res.json(
      resubmitVerification(req.auth!.sub, {
        exequaturNumber: req.body?.exequaturNumber,
        specialtyId: req.body?.specialtyId,
      })
    );
  } catch (err) {
    sendBillingError(
      res,
      err,
      { message: "Verification failed", code: "VERIFY_ERROR" },
      ["MISSING_FIELDS", "INVALID_SPECIALTY"]
    );
  }
});

/**
 * POST /billing/verify-exequatur — removed in item 20: the separate RD$500
 * verification payment no longer exists (verification is included in the plan).
 */
billingRouter.post("/verify-exequatur", requireDoctorAuth, (_req, res) => {
  res.status(410).json({
    error:
      "La verificación del exequátur ahora está incluida en el plan. / Exequátur verification is now included in the plan.",
    code: "VERIFICATION_INCLUDED_IN_PLAN",
  });
});

/**
 * Stripe webhook — mounted with express.raw in index.ts.
 * Verifies signature when STRIPE_WEBHOOK_SECRET is set; otherwise loose JSON parse.
 */
export async function billingWebhookHandler(
  req: Request,
  res: Response
): Promise<void> {
  const signature = req.headers["stripe-signature"];
  const sig = Array.isArray(signature) ? signature[0] : signature;
  const rawBody = req.body as Buffer;

  try {
    const result = await handleStripeWebhook(rawBody, sig);
    res.json(result);
  } catch (err) {
    const code = (err as { code?: string }).code;
    const message = err instanceof Error ? err.message : "Webhook error";
    recordEvent({
      type: "webhook.rejected",
      level: code === "WEBHOOK_SIGNATURE_INVALID" ? "warn" : "error",
      summary:
        code === "WEBHOOK_SIGNATURE_INVALID"
          ? "Webhook de Stripe rechazado: firma inválida o ausente (¿STRIPE_WEBHOOK_SECRET correcto?)"
          : "Webhook de Stripe rechazado: no se pudo procesar",
      details: { code: code ?? "WEBHOOK_ERROR", message, signaturePresent: Boolean(sig) },
    });
    if (code === "WEBHOOK_SIGNATURE_INVALID") {
      res.status(400).json({ error: "Webhook signature invalid", code });
      return;
    }
    res.status(400).json({ error: "Webhook error", code: code ?? "WEBHOOK_ERROR" });
  }
}


