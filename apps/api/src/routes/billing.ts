import { Router, type Request, type Response } from "express";
import { requireDoctorAuth } from "../middleware/auth";
import {
  fakeVerifyExequatur,
  getBillingMode,
  getDoctorBillingStatus,
  handleStripeWebhook,
  startBoostCheckout,
  startSubscribeCheckout,
} from "../services/billing";
import { paymentEvents } from "../data/billingStore";
import { getPrimaryFrontendUrl } from "../config/origins";

export const billingRouter = Router();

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
    const code = (err as { code?: string }).code;
    const message = err instanceof Error ? err.message : "Subscribe failed";
    const status =
      code === "DOCTOR_NOT_FOUND"
        ? 404
        : code === "STRIPE_NOT_CONFIGURED"
          ? 503
          : 500;
    res.status(status).json({ error: message, code: code ?? "BILLING_ERROR" });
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
    const code = (err as { code?: string }).code;
    const message = err instanceof Error ? err.message : "Boost failed";
    const status =
      code === "DOCTOR_NOT_FOUND"
        ? 404
        : code === "STRIPE_NOT_CONFIGURED"
          ? 503
          : 500;
    res.status(status).json({ error: message, code: code ?? "BILLING_ERROR" });
  }
});

/**
 * POST /billing/verify-exequatur
 * Doctor auth. Body: { exequaturNumber, specialtyId }.
 * Fake mode: charge RD$500, set verificationStatus pending.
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
    const code = (err as { code?: string }).code;
    const message = err instanceof Error ? err.message : "Verification failed";
    const status =
      code === "DOCTOR_NOT_FOUND"
        ? 404
        : code === "MISSING_FIELDS" ||
            code === "INVALID_SPECIALTY" ||
            code === "ALREADY_PENDING" ||
            code === "ALREADY_VERIFIED"
          ? 400
          : 500;
    res.status(status).json({ error: message, code: code ?? "VERIFY_ERROR" });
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

