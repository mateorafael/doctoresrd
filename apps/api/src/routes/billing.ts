import { Router, type Request, type Response } from "express";
import { requireDoctorAuth } from "../middleware/auth";
import {
  cancelSubscription,
  fakeVerifyExequatur,
  getBillingMode,
  getDoctorBillingStatus,
  handleStripeWebhook,
  reactivateSubscription,
  startBoostCheckout,
  startSubscribeCheckout,
} from "../services/billing";
import { paymentEvents } from "../data/billingStore";
import { isBillingConflictError } from "../services/billingGuards";
import { getPrimaryFrontendUrl } from "../config/origins";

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

billingRouter.get("/status", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  const status = getDoctorBillingStatus(doctorId);
  if (!status) {
    res.status(404).json({ error: "Doctor not found", code: "DOCTOR_NOT_FOUND" });
    return;
  }
  res.json(status);
});

billingRouter.get("/events", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  res.json(paymentEvents.filter((e) => e.doctorId === doctorId));
});

billingRouter.post("/subscribe", requireDoctorAuth, async (req, res) => {
  const doctorId = req.auth!.sub;
  const successUrl =
    (req.body?.successUrl as string) ||
    `${getPrimaryFrontendUrl()}/doctor?billing=success`;
  const cancelUrl =
    (req.body?.cancelUrl as string) ||
    `${getPrimaryFrontendUrl()}/doctor?billing=cancel`;

  try {
    const result = await startSubscribeCheckout(doctorId, successUrl, cancelUrl);
    res.json(result);
  } catch (err) {
    sendBillingError(res, err, { message: "Subscribe failed", code: "BILLING_ERROR" });
  }
});

billingRouter.post("/boost", requireDoctorAuth, async (req, res) => {
  const doctorId = req.auth!.sub;
  const successUrl =
    (req.body?.successUrl as string) ||
    `${getPrimaryFrontendUrl()}/doctor?billing=boost-success`;
  const cancelUrl =
    (req.body?.cancelUrl as string) ||
    `${getPrimaryFrontendUrl()}/doctor?billing=cancel`;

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
 * POST /billing/verify-exequatur
 * Doctor auth. Body: { exequaturNumber, specialtyId }.
 * Fake mode: charge RD$500, set verificationStatus pending.
 * 409 when verification is already pending (paid, in review) or verified.
 */
billingRouter.post("/verify-exequatur", requireDoctorAuth, (req, res) => {
  const doctorId = req.auth!.sub;
  try {
    const result = fakeVerifyExequatur(doctorId, {
      exequaturNumber: req.body?.exequaturNumber,
      specialtyId: req.body?.specialtyId,
    });
    res.json(result);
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
    if (code === "WEBHOOK_SIGNATURE_INVALID") {
      res.status(400).json({ error: message, code });
      return;
    }
    res.status(400).json({ error: message, code: code ?? "WEBHOOK_ERROR" });
  }
}

/** Public helper for health/docs */
export function billingModeInfo() {
  return { mode: getBillingMode() };
}

