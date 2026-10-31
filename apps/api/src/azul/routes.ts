/** Rutas AZUL: retorno de Payment Page, doctor, institución y admin. Montadas solo con BILLING_MODE=azul (salvo /billing/azul/status). */
import express, { Router, type NextFunction, type Request, type Response } from "express";
import { PAYMENT_TERMS_VERSION, type BillingInterval } from "@doctoresrd/shared";
import { requireDoctorAuth } from "../middleware/auth";
import { getDoctor } from "../data/fake";
import { isFreeMode } from "../services/freeMode";
import { getPricingConfig } from "../services/pricingConfig";
import { missingAzulEnv, paymentPageReady, getAzulConfig } from "./config";
import {
  AzulError, PAYMENT_TERMS_HASH, azulBillingEnabled, cancelSubscription, currentQuote, handlePaymentPageReturn, markManualPaid,
  publicPayment, publicSub, refundPayment, resumeSubscription, savePricingOverride, startCheckout, type Owner,
} from "./service";
import { azulStore } from "./store";
import { getSignupPlan } from "./signupPlan";

type H = (req: Request, res: Response) => Promise<unknown>;
const wrap = (h: H) => (req: Request, res: Response, next: NextFunction) => {
  h(req, res).catch((e) => {
    if (e instanceof AzulError) return void res.status(e.status).json({ error: e.message, code: e.code });
    next(e);
  });
};

function interval(v: unknown): BillingInterval {
  return v === "annual" ? "annual" : "monthly";
}

/** Retorno del navegador desde AZUL. Se monta antes del middleware CSRF (AZUL puede volver por POST). */
export function azulReturnRouter(): Router {
  const r = Router();
  const handler = wrap(async (req, res) => {
    const q = { ...(req.query as Record<string, string>), ...((req.body as Record<string, string>) ?? {}) };
    const result = String(req.params.result);
    const out = await handlePaymentPageReturn(["approved", "declined", "cancel"].includes(result) ? result : "invalid", q);
    const base = getAzulConfig().frontendUrl;
    const path = out.ownerType === "institution" ? "/instituciones/ingresar" : "/area";
    res.redirect(303, `${base}${path}?seccion=${out.ownerType === "institution" ? "pagos" : "plan"}&pago=${out.outcome}`);
  });
  r.get("/billing/azul/return/:result", handler);
  r.post("/billing/azul/return/:result", express.urlencoded({ extended: false, limit: "16kb" }), handler);
  return r;
}

async function ownerState(o: Owner) {
  const st = azulStore();
  const sub = await st.getSub(o.ownerType, o.ownerId);
  const payments = sub ? (await st.listPayments(sub.id, 24)).map(publicPayment) : [];
  const [monthly, annual, chosen] = await Promise.all([currentQuote(o, "monthly"), currentQuote(o, "annual"), getSignupPlan(o.ownerType, o.ownerId)]);
  return {
    chosenInterval: chosen?.interval ?? null,
    enabled: true, freeMode: isFreeMode(), available: paymentPageReady() && !isFreeMode(),
    termsVersion: PAYMENT_TERMS_VERSION, termsHash: PAYMENT_TERMS_HASH,
    subscription: publicSub(sub), payments, quotes: { monthly, annual }, pricing: getPricingConfig(),
  };
}

function ownerRoutes(r: Router, owner: (req: Request) => Owner, actor: (req: Request) => { id: string; email: string | null }) {
  r.get("/", wrap(async (req, res) => res.json(await ownerState(owner(req)))));
  r.post("/checkout", wrap(async (req, res) => {
    const a = actor(req);
    const out = await startCheckout({
      ...owner(req), actorId: a.id, email: a.email, interval: interval(req.body?.interval), acceptTerms: req.body?.acceptTerms,
      termsVersion: req.body?.termsVersion, ip: req.ip ?? null, userAgent: req.get("user-agent") ?? null,
    });
    res.json(out);
  }));
  r.post("/cancel", wrap(async (req, res) => res.json({ subscription: publicSub(await cancelSubscription(owner(req))) })));
  r.post("/resume", wrap(async (req, res) => res.json({ subscription: publicSub(await resumeSubscription(owner(req))) })));
}

export function doctorAzulRouter(): Router {
  const r = Router();
  r.use(requireDoctorAuth);
  ownerRoutes(
    r,
    (req) => ({ ownerType: "doctor", ownerId: req.auth!.sub }),
    (req) => ({ id: req.auth!.sub, email: getDoctor(req.auth!.sub)?.email ?? req.auth!.email ?? null })
  );
  return r;
}

/** Montar detrás de requireInst() + instCsrf; solo el dueño de la institución paga. */
export function institutionAzulRouter(): Router {
  const r = Router();
  r.use((req, res, next) => {
    if (req.inst?.user.role !== "owner") return void res.status(403).json({ error: "Solo el dueño de la institución gestiona los pagos.", code: "FORBIDDEN" });
    next();
  });
  ownerRoutes(
    r,
    (req) => ({ ownerType: "institution", ownerId: req.inst!.institution.id }),
    (req) => ({ id: req.inst!.user.id, email: req.inst!.institution.email || req.inst!.user.email })
  );
  return r;
}

/** /admin/azul (detrás de requireAdminAuth). */
export function adminAzulRouter(): Router {
  const r = Router();
  r.get("/", wrap(async (_req, res) => {
    const st = azulStore();
    const subs = await st.listSubs();
    const payments = await st.listPayments(undefined, 300);
    const byId = new Map(subs.map((s) => [s.id, s]));
    res.json({
      enabled: azulBillingEnabled(), freeMode: isFreeMode(), env: getAzulConfig().env, missingEnv: missingAzulEnv(), pricing: getPricingConfig(),
      subscriptions: subs.map((s) => ({ id: s.id, ownerType: s.ownerType, ownerId: s.ownerId, email: s.billingEmail, ...publicSub(s) })),
      payments: payments.map((p) => ({ ...publicPayment(p), ownerType: byId.get(p.subscriptionId)?.ownerType ?? null, ownerId: byId.get(p.subscriptionId)?.ownerId ?? null })),
    });
  }));
  r.post("/manual-payment", wrap(async (req, res) => {
    const b = req.body ?? {};
    if (b.ownerType !== "doctor" && b.ownerType !== "institution") throw new AzulError("BAD_OWNER", 400, "Tipo de cuenta inválido.");
    if (typeof b.ownerId !== "string" || !b.ownerId.trim()) throw new AzulError("BAD_OWNER", 400, "Falta la cuenta.");
    const p = await markManualPaid({ ownerType: b.ownerType, ownerId: b.ownerId.trim(), interval: interval(b.interval), reference: String(b.reference ?? ""), by: req.auth?.email ?? req.auth?.sub ?? "admin", email: typeof b.email === "string" ? b.email : null });
    res.json({ payment: publicPayment(p) });
  }));
  r.post("/payments/:id/refund", wrap(async (req, res) => res.json({ payment: publicPayment(await refundPayment(String(req.params.id), req.auth?.email ?? "admin")) })));
  r.put("/pricing", wrap(async (req, res) => res.json({ pricing: await savePricingOverride(req.body ?? {}, req.auth?.email ?? "admin") })));
  return r;
}
