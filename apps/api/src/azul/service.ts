/**
 * AZUL subscription billing: checkout on the hosted Payment Page, card-token
 * renewals, cancellations, refunds and pricing overrides. Only active when
 * AZUL billing is enabled; HandyPay is the processor otherwise.
 */
import { isDemoMode } from "../config/demoMode";
/**
 * Suscripciones AZUL (BILLING_MODE=azul). Dueños: doctor (US$45 + n×US$10) o institución (n×US$10),
 * mensual o anual; n = auxiliares activos al cierre del ciclo. Primer cobro por Payment Page con
 * SaveToDataVault=1; renovaciones por token (cobro iniciado por el comercio) desde el cron.
 * Solo se guarda: token DataVault, últimos 4, marca, vencimiento del token y estados.
 */
import { TOKEN_DELETE_PREFIX } from "./tokenCleanup";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  PAYMENT_TERMS_DOCS,
  PAYMENT_TERMS_VERSION,
  formatDop,
  quote,
  type BillingInterval,
  type BillingOwnerType,
  type PricingConfig,
  type Quote,
} from "@doctoresrd/shared";
import { isFreeMode } from "../services/freeMode";
import { getPricingConfig, setPricingOverride } from "../services/pricingConfig";
import { sendMail } from "../services/mail";
import { moduleLogger } from "../observability/logger";
import * as ws from "./client";
import { getAzulConfig, paymentPageReady, webservicesReady } from "./config";
import { requestHash, verifyResponseHash, type PaymentPageRequest, type PaymentPageResponse } from "./hash";
import { issueCreditNote, issueInvoice } from "./invoice";
import { acquirerRetentionCents, normalizeTaxId } from "./fiscal";
import { SUB_PROVIDER_DEFAULTS, azulStore, type Pay, type Sub } from "./store";

const log = moduleLogger("azul");

/** Reintentos tras el primer rechazo: días 1, 3 y 7. Después, suspensión. */
export const RETRY_DAYS = [1, 3, 7] as const;
const DAY = 86_400_000;

/** Hash of the payment terms the customer accepts at checkout. */
export const PAYMENT_TERMS_HASH = createHash("sha256").update(PAYMENT_TERMS_VERSION + "\n" + PAYMENT_TERMS_DOCS.join("\n---\n")).digest("hex");

/** AZUL billing error with HTTP status and code. */
export class AzulError extends Error {
  constructor(public code: string, public status: number, message: string) {
    super(message);
  }
}

/** True when AZUL billing is switched on. */
export function azulBillingEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (isDemoMode(env)) return false;
  return (env.BILLING_MODE ?? "").trim().toLowerCase() === "azul";
}

/** Adds one billing interval (month or year) to a date. */
export function addInterval(d: Date, interval: string): Date {
  const r = new Date(d);
  if (interval === "annual") r.setUTCFullYear(r.getUTCFullYear() + 1);
  else r.setUTCMonth(r.getUTCMonth() + 1);
  return r;
}

/** New unique order number for AZUL. */
function newOrderNumber(prefix: string): string {
  // AZUL OrderNumber: alfanumérico corto (15).
  return (prefix + Date.now().toString(36) + randomBytes(4).toString("hex")).toUpperCase().slice(0, 15);
}

/** Dominican calendar date as YYYYMMDD (AZUL format). */
function ymd(d: Date): string {
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

/** Who pays: a doctor, pharmacy or laboratory. */
export type Owner = { ownerType: BillingOwnerType; ownerId: string };

/** Price quote (plan, extra seats, ITBIS) for an owner and interval. */
export async function currentQuote(o: Owner, interval: BillingInterval, cfg: PricingConfig = getPricingConfig()): Promise<Quote> {
  const n = await azulStore().countActiveAuxiliares(o.ownerType, o.ownerId);
  return quote(o.ownerType, n, interval, cfg);
}

/** Subscription as shown to the owner. */
export function publicSub(s: Sub | null) {
  if (!s) return null;
  return {
    status: s.status,
    interval: s.interval,
    cancelAtPeriodEnd: s.cancelAtPeriodEnd,
    currentPeriodEnd: s.currentPeriodEnd?.toISOString() ?? null,
    card: s.cardLast4 || s.cardBrand ? { last4: s.cardLast4, brand: s.cardBrand, expiry: s.tokenExpiry } : null,
    failedAttempts: s.failedAttempts,
    nextRetryAt: s.nextRetryAt?.toISOString() ?? null,
  };
}

/** Payment as shown to the owner. */
export function publicPayment(p: Pay) {
  return {
    id: p.id, kind: p.kind, status: p.status, orderNumber: p.orderNumber, interval: p.interval, auxCount: p.auxCount,
    planCents: p.planCents, auxCents: p.auxCents, subtotalCents: p.subtotalCents, itbisCents: p.itbisCents, totalCents: p.totalCents,
    rate: p.rate, periodStart: p.periodStart.toISOString(), periodEnd: p.periodEnd.toISOString(), paidAt: p.paidAt?.toISOString() ?? null,
    responseMessage: p.responseMessage, receiptNumber: p.receiptNumber?.startsWith("ECF") ? null : p.receiptNumber, invoiceKind: p.kind === "refund" ? "receipt_refund" : "receipt", reference: p.reference, createdAt: p.createdAt.toISOString(),
    itbisRetainedCents: p.itbisRetainedCents ?? 0, hasBuyerTaxId: !!p.buyerTaxId, currency: p.currency ?? "DOP", provider: p.provider ?? "azul",
  };
}

// ---------- Checkout (Payment Page) ----------

type CheckoutInput = Owner & {
  actorId: string;
  interval: BillingInterval;
  acceptTerms: unknown;
  termsVersion?: unknown;
  email?: string | null;
  /** RNC/cédula para factura de crédito fiscal (e-CF 31). */
  buyerTaxId?: unknown;
  ip?: string | null;
  userAgent?: string | null;
};

type CheckoutResult = { action: string; method: "POST"; fields: Record<string, string>; orderNumber: string; quote: Quote };

/** Creates a pending payment and the signed Payment Page request. */
export async function startCheckout(i: CheckoutInput): Promise<CheckoutResult> {
  if (isFreeMode()) throw new AzulError("FREE_MODE", 409, "DoctoresRD es gratis por ahora; no hace falta pagar.");
  if (!paymentPageReady()) throw new AzulError("AZUL_NOT_CONFIGURED", 503, "Los pagos con tarjeta aún no están disponibles.");
  if (i.acceptTerms !== true) throw new AzulError("TERMS_REQUIRED", 400, "Debes aceptar los Términos y políticas de pago.");
  if (i.termsVersion !== undefined && i.termsVersion !== PAYMENT_TERMS_VERSION) throw new AzulError("TERMS_OUTDATED", 409, "Los términos cambiaron; recarga la página.");
  if (i.interval !== "monthly" && i.interval !== "annual") throw new AzulError("BAD_INTERVAL", 400, "Plan inválido.");
  const st = azulStore();
  const existing = await st.getSub(i.ownerType, i.ownerId);
  const recovering = existing && (existing.status === "past_due" || existing.status === "suspended");
  if (existing?.status === "active") throw new AzulError("ALREADY_ACTIVE", 409, "Tu suscripción ya está activa.");
  const interval: BillingInterval = recovering ? (existing!.interval as BillingInterval) : i.interval;
  const q = await currentQuote(i, interval);
  if (q.totalCents <= 0) throw new AzulError("NO_CHARGE", 409, "No hay nada que cobrar: no tienes auxiliares activos.");

  const now = new Date();
  const periodStart = existing?.status === "past_due" && existing.currentPeriodEnd ? existing.currentPeriodEnd : now;
  const periodEnd = addInterval(periodStart, interval);
  const sub = await st.upsertSub(
    i.ownerType, i.ownerId,
    { id: randomUUID(), ownerType: i.ownerType, ownerId: i.ownerId, interval, status: "pending", cancelAtPeriodEnd: false, currentPeriodStart: null, currentPeriodEnd: null,
      dataVaultToken: null, cardLast4: null, cardBrand: null, tokenExpiry: null, failedAttempts: 0, pastDueSince: null, nextRetryAt: null, billingEmail: i.email ?? null, buyerTaxId: normalizeTaxId(i.buyerTaxId), ...SUB_PROVIDER_DEFAULTS },
    { ...(recovering ? {} : { interval }), ...(i.email ? { billingEmail: i.email } : {}), ...(normalizeTaxId(i.buyerTaxId) ? { buyerTaxId: normalizeTaxId(i.buyerTaxId) } : {}) }
  );
  await st.addAcceptance({
    id: randomUUID(), ownerType: i.ownerType, ownerId: i.ownerId, actorId: i.actorId, version: PAYMENT_TERMS_VERSION, hash: PAYMENT_TERMS_HASH,
    ipHash: i.ip ? createHash("sha256").update(i.ip).digest("hex").slice(0, 32) : null, userAgent: (i.userAgent ?? "").slice(0, 300) || null,
  });
  const orderNumber = newOrderNumber(recovering ? "U" : "I");
  await st.createPayment({
    id: randomUUID(), subscriptionId: sub.id, kind: recovering ? "update_card" : "initial", orderNumber, periodStart, periodEnd, interval, auxCount: q.auxiliares, buyerTaxId: sub.buyerTaxId ?? null,
    planCents: q.planCents, auxCents: q.auxCents, subtotalCents: q.subtotalCents, itbisCents: q.itbisCents, totalCents: q.totalCents, rate: q.rate,
  });

  const cfg = getAzulConfig();
  const ret = (r: string) => `${cfg.returnBaseUrl}/billing/azul/return/${r}`;
  const req: PaymentPageRequest = {
    MerchantId: cfg.merchantId, MerchantName: cfg.merchantName, MerchantType: cfg.merchantType, CurrencyCode: "$", OrderNumber: orderNumber,
    Amount: String(q.totalCents), ITBIS: String(q.itbisCents), ApprovedUrl: ret("approved"), DeclinedUrl: ret("declined"), CancelUrl: ret("cancel"),
    UseCustomField1: "0", CustomField1Label: "", CustomField1Value: "", UseCustomField2: "0", CustomField2Label: "", CustomField2Value: "",
  };
  const fields: Record<string, string> = { ...req, SaveToDataVault: "1", Locale: "ES", AuthHash: requestHash(req, cfg.authKey) };
  return { action: cfg.paymentPageUrl, method: "POST", fields, orderNumber, quote: q };
}

/** Respuesta del navegador desde AZUL (ApprovedUrl/DeclinedUrl/CancelUrl). Devuelve el resultado para redirigir. */
export async function handlePaymentPageReturn(result: string, q: PaymentPageResponse): Promise<{ outcome: "approved" | "declined" | "canceled" | "invalid"; ownerType?: string }> {
  const st = azulStore();
  const order = (q.OrderNumber ?? "").trim();
  const pay = order ? await st.getPaymentByOrder(order) : null;
  if (!pay) return { outcome: "invalid" };
  const sub = await st.getSubById(pay.subscriptionId);
  if (!sub) return { outcome: "invalid" };
  if (pay.status !== "pending") return { outcome: pay.status === "approved" ? "approved" : "declined", ownerType: sub.ownerType };
  if (result === "cancel") {
    await st.updatePayment(pay.id, { status: "error", responseMessage: "Cancelado por el usuario" });
    return { outcome: "canceled", ownerType: sub.ownerType };
  }
  if (!verifyResponseHash(q, getAzulConfig().authKey)) {
    log.warn({ order }, "azul: AuthHash de respuesta inválido");
    return { outcome: "invalid", ownerType: sub.ownerType };
  }
  if (String(q.Amount ?? "") !== String(pay.totalCents)) {
    log.warn({ order }, "azul: monto de respuesta no coincide");
    return { outcome: "invalid", ownerType: sub.ownerType };
  }
  const approved = result === "approved" && q.IsoCode === "00";
  if (!approved) {
    await st.updatePayment(pay.id, { status: "declined", isoCode: q.IsoCode ?? null, responseMessage: (q.ResponseMessage || q.ErrorDescription || "Rechazado").slice(0, 200) });
    return { outcome: "declined", ownerType: sub.ownerType };
  }
  const token = (q.DataVaultToken ?? "").trim();
  const exp = (q.DataVaultExpiration ?? "").trim();
  const masked = (q.CardNumber ?? "").replace(/\D/g, "");
  const card = token
    ? { dataVaultToken: token, cardBrand: (q.DataVaultBrand ?? "").trim().slice(0, 30) || null, tokenExpiry: /^\d{6}$/.test(exp) ? exp : null, cardLast4: masked.length >= 4 ? masked.slice(-4) : null }
    : {};
  // Paid status, active token, legacy rights and cleanup intent commit together.
  const { payment: paid, subscription: updated, applied } = await st.approveCheckout(pay.id, {
    status: "approved", isoCode: q.IsoCode ?? null, responseMessage: (q.ResponseMessage ?? "APROBADA").slice(0, 200), authorizationCode: q.AuthorizationCode ?? null,
    rrn: q.RRN ?? null, azulOrderId: q.AzulOrderId ?? null, paidAt: new Date(), itbisRetainedCents: acquirerRetentionCents(pay.totalCents),
  }, {
    ...card, status: "active", currentPeriodStart: pay.periodStart, currentPeriodEnd: pay.periodEnd, failedAttempts: 0, pastDueSince: null, nextRetryAt: null, cancelAtPeriodEnd: false,
  });
  if (!applied) return { outcome: paid.status === "approved" ? "approved" : "declined", ownerType: sub.ownerType };
  await retryTokenDeletions(sub.id).catch(() => log.warn({ subscriptionId: sub.id }, "azul: limpieza de tarjeta registrada para reintento"));
  await finalizeApproved(paid, updated);
  return { outcome: "approved", ownerType: sub.ownerType };
}

/** Activates or extends the subscription after an approved payment. */
async function finalizeApproved(p: Pay, s: Sub): Promise<void> {
  const inv = issueInvoice(p, p.buyerTaxId);
  await azulStore().updatePayment(p.id, { receiptNumber: inv.number, invoiceKind: inv.kind });
  if (s.billingEmail) {
    const lines = inv.lines.map((l) => `- ${l.description}${l.quantity > 1 ? ` × ${l.quantity}` : ""}: ${formatDop(l.totalCents)}`).join("\n");
    await mail(s.billingEmail, `Pago recibido — DoctoresRD (${inv.number})`,
      `Recibimos tu pago. Gracias.\n\n${lines}\nSubtotal: ${formatDop(p.subtotalCents)}\nITBIS (18%): ${formatDop(p.itbisCents)}\nTotal: ${formatDop(p.totalCents)}\n\nPeriodo: ${p.periodStart.toISOString().slice(0, 10)} a ${p.periodEnd.toISOString().slice(0, 10)}\nRecibo interno (no válido como comprobante fiscal): ${inv.number}\n\nDoctoresRD · contacto@doctoresrd.com`,
      "azul_receipt");
  }
}

/** Sends a billing email (failures are logged, never thrown). */
async function mail(to: string, subject: string, text: string, tag: string): Promise<void> {
  try {
    await sendMail({ to, subject, text, tag });
  } catch (e) {
    log.warn({ tag, err: (e as Error).message }, "azul: correo no enviado");
  }
}

/** Deletes a card token, swallowing errors. */
async function safeDeleteToken(token: string): Promise<boolean> {
  if (!webservicesReady()) return false;
  try {
    const r = await ws.deleteToken(token);
    return r.IsoCode === "00" || (r.ResponseMessage ?? "").toUpperCase().includes("APROBAD");
  } catch {
    return false;
  }
}


/** Server-only cleanup outbox. Never log token values or return these settings to clients. */
export async function retryTokenDeletions(subscriptionId?: string): Promise<void> {
  const st = azulStore();
  for (const job of await st.listSettings(subscriptionId ? `${TOKEN_DELETE_PREFIX}${subscriptionId}:` : TOKEN_DELETE_PREFIX, true)) {
    const value = job.value as { subscriptionId?: string; token?: string; attempts?: number; state?: string };
    if (value?.state !== "pending" || !value.token || !value.subscriptionId) continue;
    const current = await st.getSubById(value.subscriptionId);
    if (!current || current.dataVaultToken === value.token) continue;
    const deleted = await safeDeleteToken(value.token);
    await st.setSetting(job.key, deleted ? { subscriptionId: value.subscriptionId, state: "deleted" } : { ...value, attempts: (value.attempts ?? 0) + 1, lastError: "AZUL_TOKEN_DELETE_FAILED" }, null);
    if (!deleted) log.warn({ subscriptionId: value.subscriptionId }, "azul: eliminación de tarjeta anterior requiere reintento");
  }
}

// ---------- Renovaciones (cron) ----------

type CycleReport = { charged: number; failed: number; suspended: number; canceled: number; rolledFree: number; skipped: number };

/** Link for the owner to update their card. */
function updateCardUrl(s: Sub): string {
  const base = getAzulConfig().frontendUrl;
  return s.ownerType === "institution" ? `${base}/instituciones/panel?seccion=pagos` : `${base}/area?seccion=plan`;
}

/** Idempotente: la clave de cada intento es (suscripción, inicio del periodo, intento). */
export async function runBillingCycle(now: Date = new Date()): Promise<CycleReport> {
  const rep: CycleReport = { charged: 0, failed: 0, suspended: 0, canceled: 0, rolledFree: 0, skipped: 0 };
  if (!azulBillingEnabled() || isFreeMode()) return rep;
  await retryTokenDeletions().catch(() => log.warn("azul: limpieza de tarjetas requiere reintento"));
  const st = azulStore();
  for (const s of await st.listSubs({ status: ["active", "past_due"] })) {
    try {
      if (!s.currentPeriodEnd) continue;
      if (s.status === "active") {
        if (s.currentPeriodEnd.getTime() > now.getTime()) continue;
        if (s.cancelAtPeriodEnd) {
          await endSubscription(s);
          rep.canceled++;
          continue;
        }
        await chargeRenewal(s, 1, now, rep);
      } else if (s.nextRetryAt && s.nextRetryAt.getTime() <= now.getTime()) {
        await chargeRenewal(s, s.failedAttempts + 1, now, rep);
      }
    } catch (e) {
      log.error({ sub: s.id, err: (e as Error).message }, "azul: error en ciclo");
    }
  }
  return rep;
}

/** Charges a renewal with the stored token; retries and grace on failure. */
async function chargeRenewal(s: Sub, attempt: number, now: Date, rep: CycleReport): Promise<void> {
  const st = azulStore();
  const periodStart = s.currentPeriodEnd!;
  const periodEnd = addInterval(periodStart, s.interval);
  const q = await currentQuote({ ownerType: s.ownerType as BillingOwnerType, ownerId: s.ownerId }, s.interval as BillingInterval);
  if (q.totalCents <= 0) {
    // Institución sin auxiliares: no hay cobro; el periodo avanza.
    await st.updateSub(s.id, { status: "active", currentPeriodStart: periodStart, currentPeriodEnd: periodEnd, failedAttempts: 0, pastDueSince: null, nextRetryAt: null });
    rep.rolledFree++;
    return;
  }
  const orderNumber = `R${s.id.replace(/-/g, "").slice(0, 8)}${ymd(periodStart)}${attempt}`.toUpperCase();
  const pay = await st.createPayment({
    id: randomUUID(), subscriptionId: s.id, kind: "renewal", orderNumber, periodStart, periodEnd, interval: s.interval, auxCount: q.auxiliares, buyerTaxId: s.buyerTaxId ?? null,
    planCents: q.planCents, auxCents: q.auxCents, subtotalCents: q.subtotalCents, itbisCents: q.itbisCents, totalCents: q.totalCents, rate: q.rate, attempt,
  });
  if (!pay) {
    rep.skipped++; // otro proceso ya hizo este intento
    return;
  }
  let approved = false;
  let res: ws.AzulWsResponse = {};
  if (s.dataVaultToken && webservicesReady()) {
    try {
      res = await ws.saleWithToken({ token: s.dataVaultToken, amountCents: q.totalCents, itbisCents: q.itbisCents, customOrderId: orderNumber });
      approved = ws.isApproved(res);
    } catch (e) {
      // Resultado incierto: confirmar con VerifyPayment antes de declarar fallo.
      try {
        res = await ws.verifyPayment(orderNumber);
        approved = ws.isApproved(res);
      } catch {
        res = { ResponseMessage: `Error de comunicación: ${(e as Error).message}`.slice(0, 200) };
      }
    }
  } else {
    res = { ResponseMessage: s.dataVaultToken ? "Pasarela no configurada" : "Sin tarjeta registrada" };
  }
  if (approved) {
    const paid = await st.updatePayment(pay.id, {
      status: "approved", isoCode: res.IsoCode ?? null, responseMessage: (res.ResponseMessage ?? "APROBADA").slice(0, 200), authorizationCode: res.AuthorizationCode ?? null,
      rrn: res.RRN ?? null, azulOrderId: res.AzulOrderId ?? null, paidAt: now, itbisRetainedCents: acquirerRetentionCents(pay.totalCents),
    });
    const upd = await st.updateSub(s.id, { status: "active", currentPeriodStart: periodStart, currentPeriodEnd: periodEnd, failedAttempts: 0, pastDueSince: null, nextRetryAt: null });
    await finalizeApproved(paid, upd);
    rep.charged++;
    return;
  }
  await st.updatePayment(pay.id, { status: res.IsoCode ? "declined" : "error", isoCode: res.IsoCode ?? null, responseMessage: (res.ResponseMessage || res.ErrorDescription || "Rechazado").slice(0, 200) });
  const pastDueSince = s.pastDueSince ?? now;
  const retryIdx = attempt - 1; // intento 1 falla -> reintento día 1; 2 -> día 3; 3 -> día 7; 4 -> suspensión
  if (retryIdx < RETRY_DAYS.length) {
    const next = new Date(pastDueSince.getTime() + RETRY_DAYS[retryIdx] * DAY);
    await st.updateSub(s.id, { status: "past_due", failedAttempts: attempt, pastDueSince, nextRetryAt: next });
    rep.failed++;
    if (s.billingEmail) {
      await mail(s.billingEmail, "No pudimos cobrar tu suscripción de DoctoresRD",
        `No pudimos cobrar ${formatDop(q.totalCents)} a tu tarjeta${s.cardLast4 ? ` terminada en ${s.cardLast4}` : ""}.\n\nVolveremos a intentarlo el ${next.toISOString().slice(0, 10)}. Para evitar la suspensión, actualiza tu tarjeta aquí:\n${updateCardUrl(s)}\n\nSi no logramos el cobro, las funciones de crear y editar se suspenden; podrás seguir consultando y exportando tu información.\n\nDoctoresRD · contacto@doctoresrd.com`,
        "azul_dunning");
    }
  } else {
    await st.updateSub(s.id, { status: "suspended", failedAttempts: attempt, pastDueSince, nextRetryAt: null });
    rep.suspended++;
    if (s.billingEmail) {
      await mail(s.billingEmail, "Tu suscripción de DoctoresRD está suspendida",
        `No logramos cobrar tu suscripción después de varios intentos. Tu cuenta queda en modo de solo lectura: puedes consultar y exportar tu información, pero no crear ni editar.\n\nPara reactivarla, paga con tu tarjeta aquí:\n${updateCardUrl(s)}\n\nDoctoresRD · contacto@doctoresrd.com`,
        "azul_suspended");
    }
  }
}

/** Ends a subscription (profile hidden) and deletes its card token. */
async function endSubscription(s: Sub): Promise<void> {
  const deleted = s.dataVaultToken ? await safeDeleteToken(s.dataVaultToken) : true;
  await azulStore().updateSub(s.id, {
    status: "canceled", cancelAtPeriodEnd: false, nextRetryAt: null,
    // Si AZUL no confirmó el borrado, conservamos el token para reintentar; nunca se vuelve a cobrar (estado canceled).
    ...(deleted ? { dataVaultToken: null } : {}),
  });
}

// ---------- Cancelación ----------

export async function cancelSubscription(o: Owner): Promise<Sub> {
  const st = azulStore();
  const s = await st.getSub(o.ownerType, o.ownerId);
  if (!s || s.status === "canceled" || s.status === "pending") throw new AzulError("NO_SUBSCRIPTION", 404, "No tienes una suscripción activa.");
  if (s.status === "active") return st.updateSub(s.id, { cancelAtPeriodEnd: true });
  await endSubscription(s); // past_due / suspended: no hay periodo pagado vigente
  return (await st.getSubById(s.id))!;
}

/** Resumes a subscription that was set to cancel. */
export async function resumeSubscription(o: Owner): Promise<Sub> {
  const st = azulStore();
  const s = await st.getSub(o.ownerType, o.ownerId);
  if (!s || s.status !== "active" || !s.cancelAtPeriodEnd) throw new AzulError("NOT_CANCELING", 409, "La suscripción no está en proceso de cancelación.");
  return st.updateSub(s.id, { cancelAtPeriodEnd: false });
}

/** Barrido: borra tokens de suscripciones canceladas cuyo borrado en AZUL quedó pendiente. */
export async function sweepCanceledTokens(): Promise<void> {
  for (const s of await azulStore().listSubs({ status: ["canceled"] })) {
    if (s.dataVaultToken && (await safeDeleteToken(s.dataVaultToken))) await azulStore().updateSub(s.id, { dataVaultToken: null });
  }
}

// ---------- Admin ----------

/** Pago recibido por Link de Pagos AZUL (fuera del sistema): el admin lo marca como pagado. */
/** viaCard: Link de Pagos de AZUL (tarjeta => AZUL retiene 2%); false = transferencia (sin retención). */
export async function markManualPaid(a: Owner & { interval: BillingInterval; reference: string; by: string; email?: string | null; viaCard?: boolean; buyerTaxId?: unknown }): Promise<Pay> {
  if (!a.reference?.trim()) throw new AzulError("REFERENCE_REQUIRED", 400, "Indica la referencia del Link de Pagos.");
  const st = azulStore();
  const now = new Date();
  const ex = await st.getSub(a.ownerType, a.ownerId);
  const interval = a.interval === "annual" ? "annual" : "monthly";
  const sub = ex ?? (await st.upsertSub(a.ownerType, a.ownerId, {
    id: randomUUID(), ownerType: a.ownerType, ownerId: a.ownerId, interval, status: "pending", cancelAtPeriodEnd: false, currentPeriodStart: null, currentPeriodEnd: null,
    dataVaultToken: null, cardLast4: null, cardBrand: null, tokenExpiry: null, failedAttempts: 0, pastDueSince: null, nextRetryAt: null, billingEmail: a.email ?? null, buyerTaxId: normalizeTaxId(a.buyerTaxId), ...SUB_PROVIDER_DEFAULTS,
  }, {}));
  const periodStart = sub.currentPeriodEnd && (sub.status === "active" || sub.status === "past_due") && (sub.status === "past_due" || sub.currentPeriodEnd > now) ? sub.currentPeriodEnd : now;
  const periodEnd = addInterval(periodStart, interval);
  const q = await currentQuote(a, interval);
  const pay = await st.createPayment({
    id: randomUUID(), subscriptionId: sub.id, kind: "manual", orderNumber: newOrderNumber("M"), periodStart, periodEnd, interval, auxCount: q.auxiliares,
    buyerTaxId: normalizeTaxId(a.buyerTaxId) ?? sub.buyerTaxId ?? null, itbisRetainedCents: a.viaCard === false ? 0 : acquirerRetentionCents(q.totalCents),
    planCents: q.planCents, auxCents: q.auxCents, subtotalCents: q.subtotalCents, itbisCents: q.itbisCents, totalCents: q.totalCents, rate: q.rate,
    status: "approved", paidAt: now, reference: `${a.reference.trim().slice(0, 100)} (por ${a.by})`, responseMessage: "Link de Pagos (manual)",
  });
  const upd = await st.updateSub(sub.id, { interval, status: "active", currentPeriodStart: periodStart, currentPeriodEnd: periodEnd, failedAttempts: 0, pastDueSince: null, nextRetryAt: null, cancelAtPeriodEnd: false });
  await finalizeApproved(pay!, upd);
  return (await st.getPayment(pay!.id))!;
}

/** Refunds a payment and records who did it. */
export async function refundPayment(id: string, by: string): Promise<Pay> {
  const st = azulStore();
  const p = await st.getPayment(id);
  if (p?.status === "refunded" && p.kind !== "refund") {
    await st.reconcileRefundedPeriod(p.subscriptionId, p.periodStart, p.periodEnd);
    return p;
  }
  if (!p || p.status !== "approved" || p.kind === "refund") throw new AzulError("NOT_REFUNDABLE", 409, "Ese pago no se puede reembolsar.");
  if (p.kind !== "manual") {
    if (!webservicesReady()) throw new AzulError("AZUL_NOT_CONFIGURED", 503, "AZUL no está configurado para reembolsos.");
    if (!p.azulOrderId || !p.paidAt) throw new AzulError("NOT_REFUNDABLE", 409, "Falta el AzulOrderId del pago original.");
  }
  // Reserve the unique order BEFORE touching AZUL. A timeout is uncertain, not
  // permission to issue another refund: retain the attempt for reconciliation.
  const reserved = await st.createPayment({
    id: randomUUID(), subscriptionId: p.subscriptionId, kind: "refund", orderNumber: `F${p.orderNumber}`.slice(0, 40), periodStart: p.periodStart, periodEnd: p.periodEnd,
    interval: p.interval, auxCount: p.auxCount, planCents: -p.planCents, auxCents: -p.auxCents, subtotalCents: -p.subtotalCents, itbisCents: -p.itbisCents, totalCents: -p.totalCents,
    rate: p.rate, refundOfId: p.id, buyerTaxId: p.buyerTaxId ?? null, itbisRetainedCents: -(p.itbisRetainedCents ?? 0), reference: `por ${by}`,
  });
  if (!reserved) {
    const existing = await st.getPaymentByOrder(`F${p.orderNumber}`.slice(0, 40));
    if (existing?.status === "approved" && existing.refundOfId === p.id) {
      const original = await st.updatePayment(p.id, { status: "refunded" });
      await st.reconcileRefundedPeriod(p.subscriptionId, p.periodStart, p.periodEnd);
      return original;
    }
    throw new AzulError("ALREADY_REFUNDED", 409, "Ese pago ya tiene un intento de reembolso. Revisa su resultado antes de volver a intentarlo.");
  }
  let res: ws.AzulWsResponse = { IsoCode: "00", ResponseMessage: "Reembolso manual" };
  try {
    if (p.kind !== "manual") {
      res = await ws.refund({ azulOrderId: p.azulOrderId!, originalDate: ymd(p.paidAt!), amountCents: p.totalCents, itbisCents: p.itbisCents, customOrderId: `F${p.orderNumber}`.slice(0, 15) });
      if (!ws.isApproved(res)) {
        await st.updatePayment(reserved.id, { status: "declined", responseMessage: (res.ResponseMessage ?? "Rechazado").slice(0, 200) });
        throw new AzulError("REFUND_DECLINED", 502, "AZUL rechazó el reembolso. Revisa el resultado con soporte.");
      }
    }
  } catch (e) {
    if (!(e instanceof AzulError)) await st.updatePayment(reserved.id, { status: "error", responseMessage: "Resultado incierto: requiere conciliación con AZUL" });
    throw e;
  }
  const r = await st.updatePayment(reserved.id, { status: "approved", paidAt: new Date(), azulOrderId: res.AzulOrderId ?? null, responseMessage: (res.ResponseMessage ?? "").slice(0, 200) });
  const cn = issueCreditNote(p, r);
  await st.updatePayment(r.id, { receiptNumber: cn.number, invoiceKind: cn.kind });
  const original = await st.updatePayment(p.id, { status: "refunded" });
  await st.reconcileRefundedPeriod(p.subscriptionId, p.periodStart, p.periodEnd);
  return original;
}

const PRICING_KEY = "pricing";

/** Loads the admin pricing override from storage. */
export async function loadPricingOverride(): Promise<void> {
  try {
    // Repair pre-sync subscriptions at boot without charging or changing AZUL state.
    if (azulBillingEnabled()) {
      for (const s of await azulStore().listSubs()) await azulStore().updateSub(s.id, {});
    }
    const v = (await azulStore().getSetting(PRICING_KEY)) as Partial<PricingConfig> | undefined;
    if (v && typeof v === "object") setPricingOverride(v);
  } catch (e) {
    log.warn({ err: (e as Error).message }, "azul: no se pudo cargar la tasa guardada");
  }
}

/** Saves the admin pricing override (exchange rate, annual months). */
export async function savePricingOverride(input: { rate?: unknown; rateDate?: unknown; annualMonths?: unknown }, by: string): Promise<PricingConfig> {
  const rate = Number(input.rate);
  if (!Number.isFinite(rate) || rate < 1 || rate > 1000) throw new AzulError("BAD_RATE", 400, "Tasa inválida.");
  const rateDate = String(input.rateDate ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rateDate) || Number.isNaN(Date.parse(rateDate))) throw new AzulError("BAD_DATE", 400, "Fecha inválida (AAAA-MM-DD).");
  const o: Partial<PricingConfig> = { rate: Math.round(rate * 10_000) / 10_000, rateDate };
  await azulStore().setSetting(PRICING_KEY, o, by);
  setPricingOverride(o);
  return getPricingConfig();
}

