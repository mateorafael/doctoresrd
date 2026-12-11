/** Rutas HandyPay (BILLING_MODE=handypay): webhook (cuerpo crudo, antes de CSRF/JSON), doctor, institución y admin. */
import express, { Router, type NextFunction, type Request, type Response } from "express";
import { PAYMENT_TERMS_VERSION, HP_ANNUAL_ENABLED, type BillingInterval } from "@doctoresrd/shared";
import { requireDoctorAuth } from "../middleware/auth";
import { getDoctor } from "../data/fake";
import { isFreeMode } from "../services/freeMode";
import { PAYMENT_TERMS_HASH, publicPayment } from "../azul/service";
import { azulStore } from "../azul/store";
import { getSignupPlan } from "../azul/signupPlan";
import { getHandypayConfig, handypayCheckoutReady, handypayConfigProblems, HANDYPAY_WEBHOOK_PATH } from "./config";
import { verifySignature } from "./signature";
import {
  HANDLED_EVENTS, HandypayError, cancelSubscription, currentQuote, hpPublicSub, portalUrl, processEvent, refundPayment, resumeSubscription, startCheckout, syncSeats, type Owner,
} from "./service";
import { hpEventStore } from "./events";

type H = (req: Request, res: Response) => Promise<unknown>;
/** Wraps an async handler so rejections reach Express' error handler. */
const wrap = (h: H) => (req: Request, res: Response, next: NextFunction) => {
  h(req, res).catch((e) => {
    if (e instanceof HandypayError) return void res.status(e.status).json({ error: e.message, code: e.code });
    next(e);
  });
};

/** POST /billing/handypay/webhook. Montar ANTES de express.json() y del middleware CSRF/cookies. */
export function handypayWebhookRouter(): Router {
  const r = Router();
  r.post(HANDYPAY_WEBHOOK_PATH, express.raw({ type: () => true, limit: "1mb" }), wrap(async (req, res) => {
    const secret = getHandypayConfig().webhookSecret;
    if (!secret) return res.status(503).json({ error: "Webhook no configurado", code: "HANDYPAY_NOT_CONFIGURED" });
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!verifySignature(body, secret, req.get("x-handypay-signature"))) return res.status(401).json({ error: "Firma inválida" });
    let parsed: unknown;
    try {
      parsed = JSON.parse(body.toString("utf8"));
    } catch {
      return res.status(400).json({ error: "JSON inválido" });
    }
    const out = await processEvent(parsed);
    res.status(out.status).json(out.body);
  }));
  return r;
}

/** Validates the billing interval. */
function interval(v: unknown): BillingInterval {
  return v === "annual" && HP_ANNUAL_ENABLED ? "annual" : "monthly";
}

/** Subscription state, payments and quote shown to the owner. */
async function ownerState(o: Owner) {
  const st = azulStore();
  const raw = await st.getSub(o.ownerType, o.ownerId);
  const sub = raw?.provider === "handypay" ? raw : null;
  const payments = sub ? (await st.listPayments(sub.id, 24)).map(publicPayment) : [];
  const [monthly, annual, chosen] = await Promise.all([currentQuote(o, "monthly"), HP_ANNUAL_ENABLED ? currentQuote(o, "annual") : Promise.resolve(null), getSignupPlan(o.ownerType, o.ownerId)]);
  return {
    provider: "handypay" as const,
    chosenInterval: chosen?.interval === "annual" && !HP_ANNUAL_ENABLED ? "monthly" : chosen?.interval ?? null,
    enabled: true, freeMode: isFreeMode(), available: handypayCheckoutReady() && !isFreeMode(), annualEnabled: HP_ANNUAL_ENABLED,
    termsVersion: PAYMENT_TERMS_VERSION, termsHash: PAYMENT_TERMS_HASH,
    subscription: hpPublicSub(sub), payments, quotes: { monthly, annual }, currency: "USD", itbisIncluded: true,
  };
}

/** Mounts the owner billing endpoints. */
function ownerRoutes(r: Router, owner: (req: Request) => Owner, actor: (req: Request) => { id: string; email: string | null }) {
  /** Current subscription state. */
  r.get("/", wrap(async (req, res) => res.json(await ownerState(owner(req)))));
  /** Starts a HandyPay checkout. */
  r.post("/checkout", wrap(async (req, res) => {
    const a = actor(req);
    res.json(await startCheckout({
      ...owner(req), actorId: a.id, email: a.email, interval: interval(req.body?.interval), acceptTerms: req.body?.acceptTerms,
      termsVersion: req.body?.termsVersion, buyerTaxId: req.body?.buyerTaxId, ip: req.ip ?? null, userAgent: req.get("user-agent") ?? null,
    }));
  }));
  /** Cancels at period end. */
  r.post("/cancel", wrap(async (req, res) => res.json({ subscription: hpPublicSub(await cancelSubscription(owner(req))) })));
  /** Undoes a pending cancellation. */
  r.post("/resume", wrap(async (req, res) => res.json({ subscription: hpPublicSub(await resumeSubscription(owner(req))) })));
  /** Opens the customer portal. */
  r.post("/portal", wrap(async (req, res) => res.json({ url: await portalUrl(owner(req)) })));
  /** Changes the number of extra auxiliar seats. */
  r.post("/seats", wrap(async (req, res) => {
    if (isFreeMode()) throw new HandypayError("FREE_MODE", 409, "DoctoresRD es gratis por ahora; no hace falta pagar.");
    res.json(await syncSeats(owner(req)));
  }));
}

/** Doctor billing router (HandyPay). */
export function doctorHandypayRouter(): Router {
  const r = Router();
  r.use(requireDoctorAuth);
  ownerRoutes(r, (req) => ({ ownerType: "doctor", ownerId: req.auth!.sub }), (req) => ({ id: req.auth!.sub, email: getDoctor(req.auth!.sub)?.email ?? req.auth!.email ?? null }));
  return r;
}

/** Montar detrás de requireInst() + instCsrf; solo el dueño de la institución paga. */
export function institutionHandypayRouter(): Router {
  const r = Router();
  r.use((req, res, next) => {
    if (req.inst?.user.role !== "owner") return void res.status(403).json({ error: "Solo el dueño de la institución gestiona los pagos.", code: "FORBIDDEN" });
    next();
  });
  ownerRoutes(r, (req) => ({ ownerType: "institution", ownerId: req.inst!.institution.id }), (req) => ({ id: req.inst!.user.id, email: req.inst!.institution.email || req.inst!.user.email }));
  return r;
}

/** /admin/handypay (detrás de requireAdminAuth): estado de configuración (solo nombres), reembolsos y eventos. */
export function adminHandypayRouter(): Router {
  const r = Router();
  /** Admin: HandyPay subscriptions overview. */
  r.get("/", wrap(async (_req, res) => {
    const c = getHandypayConfig();
    res.json({ mode: c.mode, keyMode: c.keyMode, problems: handypayConfigProblems(c), checkoutReady: handypayCheckoutReady(c), freeMode: isFreeMode(), webhookUrl: `${c.publicApiUrl}${HANDYPAY_WEBHOOK_PATH}`, events: HANDLED_EVENTS });
  }));
  /** Admin: one webhook event. */
  r.get("/events/:id", wrap(async (req, res) => res.json({ event: await hpEventStore().get(String(req.params.id)) })));
  /** Admin: refunds a payment. */
  r.post("/payments/:id/refund", wrap(async (req, res) => res.json({ payment: publicPayment(await refundPayment(String(req.params.id), req.auth?.email ?? "admin")) })));
  return r;
}
