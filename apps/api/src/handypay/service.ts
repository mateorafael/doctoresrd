/**
 * Suscripciones HandyPay (BILLING_MODE=handypay). Precios fijos en US$ con ITBIS incluido (@doctoresrd/shared hpQuote).
 * Dueños: doctor (línea "plan" ×1 + línea "seats" ×n auxiliares) o institución (solo "seats" ×n).
 * Cada línea es una suscripción HandyPay propia (el checkout inline admite un solo precio con cantidad).
 *
 * Fuente de verdad: webhooks firmados. La URL de retorno es solo UX. El cron horario solo concilia (GET),
 * nunca cobra. Sin cobros por uso: la cantidad de asientos cambia con proration_behavior "none".
 * Fiscal: el recibo DRD-R- es interno; el e-CF propio de DoctoresRD (emisor RNC del operador) lo emite platformEcf
 * por cada pago confirmado (ambiente de pruebas de la DGII hasta la certificación). Las facturas de los médicos a sus
 * pacientes siguen siendo exclusivas de la aplicación de escritorio.
 */
import { createHash, randomUUID } from "node:crypto";
import { PAYMENT_TERMS_VERSION, PLAN_PAYMENT_GRACE_DAYS, formatUsdCents, hpQuote, hpUnitCents, splitItbisIncluded, HP_ANNUAL_ENABLED, type BillingInterval, type BillingOwnerType, type HpQuote } from "@doctoresrd/shared";
import { isFreeMode } from "../services/freeMode";
import { handypayBillingEnabled } from "../services/billingProvider";
import { sendMail } from "../services/mail";
import { moduleLogger } from "../observability/logger";
import { PAYMENT_TERMS_HASH, addInterval } from "../azul/service";
import { issueCreditNote, issueInvoice } from "../azul/invoice";
import { normalizeTaxId } from "../azul/fiscal";
import { SUB_PROVIDER_DEFAULTS, azulStore, type Pay, type Sub, type SubPatch } from "../azul/store";
import * as hp from "./client";
import { getHandypayConfig, handypayApiReady, handypayCheckoutReady } from "./config";
import { shapeOf, checkoutOf, invoiceOf, lineStatus, parseEvent, refundOf, sessionIdOf, subscriptionIdOf, subscriptionOf, customerIdOf, metadataOf, type HpEvent, type HpSubscription } from "./adapter";
import { hpEventStore } from "./events";
import { enqueuePlatformEcf } from "../platformEcf/service";

const log = moduleLogger("handypay");
const DAY = 86_400_000;
const OPEN_SESSION_TTL_MS = 20 * 60_000;

type Line = "plan" | "seats";
/** The account that pays: a doctor or an institution. */
export type Owner = { ownerType: BillingOwnerType; ownerId: string };

/** Billing error with HTTP status and code for the API response. */
export class HandypayError extends Error {
  constructor(public code: string, public status: number, message: string) {
    super(message);
  }
}

// ---------- utilidades ----------

const primaryLine = (ownerType: string): Line => (ownerType === "doctor" ? "plan" : "seats");
/** HandyPay subscription id of a line (plan or extra seats). */
const lineSubId = (s: Sub, l: Line) => (l === "plan" ? s.hpPlanSubId : s.hpSeatsSubId);
/** Stored status of a line. */
const lineStat = (s: Sub, l: Line) => (l === "plan" ? s.hpPlanStatus : s.hpSeatsStatus);
const LIVE = ["active", "past_due"];

/** Serializa los cambios de una misma suscripción dentro del proceso (webhooks concurrentes). */
const locks = new Map<string, Promise<unknown>>();
/** Serializes work per owner so webhooks and user actions don't race. */
async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  locks.set(key, run);
  try {
    return await run;
  } finally {
    if (locks.get(key) === run) locks.delete(key);
  }
}

/** Estado agregado del dueño a partir de sus líneas (la línea principal manda; cualquier línea atrasada atrasa). */
export function aggregateStatus(s: Pick<Sub, "ownerType" | "status" | "hpPlanStatus" | "hpSeatsStatus" | "hpSeatsSubId" | "pastDueSince">, now = new Date()): Sub["status"] {
  const main = primaryLine(s.ownerType);
  const statuses = [lineStat(s as Sub, main), ...(main === "plan" && s.hpSeatsSubId ? [s.hpSeatsStatus] : [])];
  if (statuses.includes("past_due")) {
    const overdue = s.pastDueSince && now.getTime() - s.pastDueSince.getTime() >= PLAN_PAYMENT_GRACE_DAYS * DAY;
    return s.status === "suspended" || overdue ? "suspended" : "past_due";
  }
  const m = lineStat(s as Sub, main);
  if (m === "active") return "active";
  if (m === "canceled") return s.status === "suspended" ? "suspended" : "canceled";
  return s.status === "active" ? "active" : "pending";
}

/** Price quote for the owner's plan and seats. */
export async function currentQuote(o: Owner, interval: BillingInterval): Promise<HpQuote | null> {
  const n = await azulStore().countActiveAuxiliares(o.ownerType, o.ownerId);
  return hpQuote(o.ownerType, n, interval);
}

/** Subscription fields safe to show the owner. */
export function hpPublicSub(s: Sub | null) {
  if (!s) return null;
  return {
    provider: "handypay" as const,
    status: s.status, interval: s.interval, cancelAtPeriodEnd: s.cancelAtPeriodEnd,
    currentPeriodEnd: s.currentPeriodEnd?.toISOString() ?? null,
    lines: { plan: s.hpPlanSubId ? s.hpPlanStatus : null, seats: s.hpSeatsSubId ? s.hpSeatsStatus : null },
    seatQty: s.hpSeatQty, pastDueSince: s.pastDueSince?.toISOString() ?? null,
    graceUntil: s.pastDueSince ? new Date(s.pastDueSince.getTime() + PLAN_PAYMENT_GRACE_DAYS * DAY).toISOString() : null,
    card: null, failedAttempts: s.failedAttempts, nextRetryAt: null,
  };
}

/** Success and cancel return URLs for checkout. */
function urls(ownerType: string) {
  const fe = getHandypayConfig().frontendUrl;
  const base = ownerType === "institution" ? `${fe}/instituciones/ingresar?seccion=pagos` : `${fe}/area?seccion=plan`;
  return { success: `${base}&pago=procesando`, cancel: `${base}&pago=cancel`, manage: ownerType === "institution" ? `${fe}/instituciones/ingresar?seccion=pagos` : `${fe}/area?seccion=plan` };
}

/** Sends a billing email; failures are logged, never thrown. */
async function mail(to: string | null, subject: string, text: string, tag: string): Promise<void> {
  if (!to) return;
  try {
    await sendMail({ to, subject, text, tag });
  } catch (e) {
    log.warn({ tag, err: (e as Error).message }, "handypay: correo no enviado");
  }
}

// ---------- checkout ----------

type CheckoutInput = Owner & {
  actorId: string; interval: BillingInterval; acceptTerms: unknown; termsVersion?: unknown; email?: string | null; ip?: string | null; userAgent?: string | null;
  /** RNC/cédula for a crédito fiscal e-CF (E31). Optional; without it the e-CF is E32. */
  buyerTaxId?: unknown;
};
type CheckoutResult = { url: string; sessionId: string | null; line: Line; quantity: number; amountCents: number; currency: "usd"; reused: boolean };

/** Elige qué línea falta pagar. Atrasos → portal (nunca una segunda suscripción). */
function nextLine(s: Sub | null, ownerType: BillingOwnerType, aux: number): Line | "portal" | "resume" | null {
  const main = primaryLine(ownerType);
  const mainStat = s ? lineStat(s, main) : null;
  if (s && (s.status === "past_due" || s.status === "suspended") && (mainStat === "past_due" || (s.hpSeatsSubId && s.hpSeatsStatus === "past_due"))) return "portal";
  if (!s || !lineSubId(s, main) || !LIVE.includes(mainStat ?? "")) return main;
  if (s.cancelAtPeriodEnd) return "resume";
  if (main === "plan" && aux > 0 && (!s.hpSeatsSubId || !LIVE.includes(s.hpSeatsStatus ?? ""))) return "seats";
  return null;
}

/** Creates the HandyPay checkout session(s) for the plan and seats. */
export async function startCheckout(i: CheckoutInput): Promise<CheckoutResult> {
  if (isFreeMode()) throw new HandypayError("FREE_MODE", 409, "DoctoresRD es gratis por ahora; no hace falta pagar.");
  if (!handypayCheckoutReady()) throw new HandypayError("HANDYPAY_NOT_CONFIGURED", 503, "Los pagos con tarjeta aún no están disponibles.");
  if (i.acceptTerms !== true) throw new HandypayError("TERMS_REQUIRED", 400, "Debes aceptar los Términos y políticas de pago.");
  if (i.termsVersion !== undefined && i.termsVersion !== PAYMENT_TERMS_VERSION) throw new HandypayError("TERMS_OUTDATED", 409, "Los términos cambiaron; recarga la página.");
  if (i.interval !== "monthly" && i.interval !== "annual") throw new HandypayError("BAD_INTERVAL", 400, "Plan inválido.");
  const st = azulStore();
  const existing = await st.getSub(i.ownerType, i.ownerId);
  if (existing && existing.provider !== "handypay" && LIVE.includes(existing.status)) throw new HandypayError("OTHER_PROVIDER", 409, "Tu suscripción actual se gestiona por otro medio de pago. Escríbenos a contacto@doctoresrd.com.");
  const aux = await st.countActiveAuxiliares(i.ownerType, i.ownerId);
  const next = nextLine(existing?.provider === "handypay" ? existing : null, i.ownerType, aux);
  if (next === "portal") throw new HandypayError("USE_PORTAL", 409, "Tienes un pago pendiente: actualiza tu tarjeta en “Gestionar pago”.");
  if (next === "resume") throw new HandypayError("USE_RESUME", 409, "Tu suscripción está programada para cancelarse: usa “Reanudar renovación”.");
  if (!next) throw new HandypayError("ALREADY_ACTIVE", 409, "Tu suscripción ya está activa.");
  // La línea de auxiliares sigue la frecuencia del plan vigente.
  const interval: BillingInterval = next === "seats" && existing?.hpPlanSubId && LIVE.includes(existing.hpPlanStatus ?? "") ? (existing.interval as BillingInterval) : i.interval;
  if (interval === "annual" && !HP_ANNUAL_ENABLED) throw new HandypayError("INTERVAL_UNAVAILABLE", 400, "El plan anual no está disponible.");
  const unit = hpUnitCents(next, interval);
  if (unit === null) throw new HandypayError("INTERVAL_UNAVAILABLE", 400, "Ese plan no está disponible.");
  const quantity = next === "plan" ? 1 : aux;
  if (quantity < 1) throw new HandypayError("NO_CHARGE", 409, "No hay nada que cobrar: no tienes auxiliares activos.");
  if (quantity > 1000) throw new HandypayError("TOO_MANY_SEATS", 409, "Demasiadas cuentas de auxiliar para un solo pago; escríbenos.");

  const sub = existing?.provider === "handypay" || (existing && !LIVE.includes(existing.status))
    ? await st.updateSub(existing!.id, { provider: "handypay", ...(next === primaryLine(i.ownerType) ? { interval } : {}), ...(i.email ? { billingEmail: i.email } : {}), ...(normalizeTaxId(i.buyerTaxId) ? { buyerTaxId: normalizeTaxId(i.buyerTaxId) } : {}) })
    : await st.upsertSub(i.ownerType, i.ownerId, {
        id: randomUUID(), ownerType: i.ownerType, ownerId: i.ownerId, interval, status: "pending", cancelAtPeriodEnd: false, currentPeriodStart: null, currentPeriodEnd: null,
        dataVaultToken: null, cardLast4: null, cardBrand: null, tokenExpiry: null, failedAttempts: 0, pastDueSince: null, nextRetryAt: null, billingEmail: i.email ?? null, buyerTaxId: normalizeTaxId(i.buyerTaxId),
        ...SUB_PROVIDER_DEFAULTS, provider: "handypay",
      }, { provider: "handypay" });

  // Doble clic / dos pestañas: reutilizar la sesión abierta en vez de crear otra (evita dos suscripciones).
  const openKey = `hp-open:${sub.id}:${next}`;
  const open = (await st.getSetting(openKey)) as { url?: string; sessionId?: string | null; at?: number; quantity?: number; interval?: string } | undefined;
  if (open?.url && open.at && Date.now() - open.at < OPEN_SESSION_TTL_MS && open.quantity === quantity && open.interval === interval) {
    return { url: open.url, sessionId: open.sessionId ?? null, line: next, quantity, amountCents: unit * quantity, currency: "usd", reused: true };
  }

  await st.addAcceptance({
    id: randomUUID(), ownerType: i.ownerType, ownerId: i.ownerId, actorId: i.actorId, version: PAYMENT_TERMS_VERSION, hash: PAYMENT_TERMS_HASH,
    ipHash: i.ip ? createHash("sha256").update(i.ip).digest("hex").slice(0, 32) : null, userAgent: (i.userAgent ?? "").slice(0, 300) || null,
  });
  const u = urls(i.ownerType);
  const per = interval === "annual" ? "anual" : "mensual";
  const session = await hp.createSubscriptionSession({
    amountCents: unit, interval, quantity, customerEmail: i.email ?? sub.billingEmail,
    name: next === "plan" ? `DoctoresRD - Plan medico (${per})` : `DoctoresRD - Cuenta de auxiliar (${per})`,
    successUrl: u.success, cancelUrl: u.cancel,
    metadata: { drdSubscriptionId: sub.id, ownerType: i.ownerType, ownerId: i.ownerId, line: next, plan: next === "plan" ? "doctor" : "auxiliar", interval, quantity: String(quantity) },
  }).catch((e) => {
    log.warn({ code: (e as { code?: string }).code }, "handypay: no se pudo crear la sesión");
    throw new HandypayError("HANDYPAY_UNAVAILABLE", 502, "No pudimos abrir la página de pago. Intenta de nuevo en unos minutos.");
  });
  await st.setSetting(openKey, { url: session.url, sessionId: session.id, at: Date.now(), quantity, interval }, i.actorId);
  if (session.id) await st.setSetting(`hp-session:${session.id}`, { subscriptionId: sub.id, line: next, interval, quantity }, i.actorId);
  return { url: session.url, sessionId: session.id, line: next, quantity, amountCents: unit * quantity, currency: "usd", reused: false };
}

// ---------- webhooks ----------

type WebhookOutcome = { status: number; body: Record<string, unknown> };

/** Resuelve nuestra suscripción y la línea del objeto del evento. */
async function resolve(o: Record<string, unknown>): Promise<{ sub: Sub; line: Line; hpSubId: string | null } | null> {
  const st = azulStore();
  const meta = metadataOf(o);
  const hpSubId = subscriptionIdOf(o);
  let sub: Sub | null = meta.drdSubscriptionId ? await st.getSubById(meta.drdSubscriptionId) : null;
  let line: Line | null = meta.line;
  const sid = sessionIdOf(o);
  if ((!sub || !line) && sid) {
    const s = (await st.getSetting(`hp-session:${sid}`)) as { subscriptionId?: string; line?: Line } | undefined;
    if (s?.subscriptionId) {
      sub = sub ?? (await st.getSubById(s.subscriptionId));
      line = line ?? s.line ?? null;
    }
  }
  if (!sub && hpSubId) sub = (await st.listSubs()).find((x) => x.hpPlanSubId === hpSubId || x.hpSeatsSubId === hpSubId) ?? null;
  if (!sub) return null;
  if (!line && hpSubId) line = sub.hpPlanSubId === hpSubId ? "plan" : sub.hpSeatsSubId === hpSubId ? "seats" : null;
  if (!line) return null;
  // Metadatos ajenos (otra cuenta) no pueden mover esta suscripción.
  if (meta.ownerId && meta.ownerId !== sub.ownerId) return null;
  return { sub, line, hpSubId };
}

/** Orden: los cambios de ESTADO de una línea solo se aplican si el evento no es más viejo que el último aplicado. */
async function isStale(sub: Sub, line: Line, at: Date): Promise<boolean> {
  const v = (await azulStore().getSetting(`hp-line:${sub.id}:${line}`)) as { at?: number } | undefined;
  return !!v?.at && at.getTime() < v.at;
}
/** Records when a line's payment was applied. */
async function markApplied(sub: Sub, line: Line, at: Date): Promise<void> {
  await azulStore().setSetting(`hp-line:${sub.id}:${line}`, { at: at.getTime() }, null);
}

/** Database patch for one line's status and subscription id. */
function linePatch(line: Line, status: string | null, hpSubId?: string | null): SubPatch {
  const p: SubPatch = line === "plan" ? { hpPlanStatus: status } : { hpSeatsStatus: status };
  if (hpSubId) Object.assign(p, line === "plan" ? { hpPlanSubId: hpSubId } : { hpSeatsSubId: hpSubId });
  return p;
}

/** Aplica un parche y recalcula el estado agregado (todo en una escritura). */
async function applyPatch(sub: Sub, patch: SubPatch, now = new Date()): Promise<Sub> {
  const merged = { ...sub, ...patch } as Sub;
  const status = aggregateStatus(merged, now);
  const clearDue = status === "active" || status === "canceled";
  return azulStore().updateSub(sub.id, { ...patch, status, ...(clearDue ? { pastDueSince: null, failedAttempts: 0 } : {}) });
}

/** Webhook: checkout finished, links the HandyPay subscription. */
async function onCheckoutCompleted(evt: HpEvent): Promise<string> {
  const r = await resolve(evt.object);
  if (!r) return "unmatched";
  const { sub, line, hpSubId } = r;
  const st = azulStore();
  await st.setSetting(`hp-open:${sub.id}:${line}`, { closedAt: Date.now() }, null);
  if (!hpSubId) return "no_subscription_id";
  const current = lineSubId(sub, line);
  if (current && current !== hpSubId && LIVE.includes(lineStat(sub, line) ?? "")) {
    // Segunda suscripción para la misma línea (dos pestañas): se programa su cancelación y se alerta al admin.
    log.error({ subscriptionId: sub.id, line }, "handypay: suscripción duplicada; se programa su cancelación — revisar reembolso");
    await st.setSetting(`hp-duplicate:${sub.id}:${hpSubId}`, { line, at: Date.now(), state: "pending" }, null);
    await hp.cancelAtPeriodEnd(hpSubId).catch(() => undefined);
    return "duplicate_subscription";
  }
  const customer = customerIdOf(evt.object);
  const co = checkoutOf(evt.object);
  if (!co.paid) {
    // Sesión completada sin pago confirmado (p. ej. método diferido): solo se enlaza; la activación llega con el cobro.
    await applyPatch(sub, { ...linePatch(line, lineStat(sub, line) && current === hpSubId ? lineStat(sub, line) : "pending", hpSubId), ...(customer ? { hpCustomerId: customer } : {}) });
    return "linked";
  }
  // Pagada: checkout.session.completed por sí solo basta para activar (HandyPay no documenta invoice.paid en su lista de eventos).
  const at = evt.created ?? new Date();
  const interval = sub.interval as BillingInterval;
  // HandyPay espera un 2xx en 10 s: el GET de apoyo (periodo/cantidad) tiene tope de 5 s y es opcional (si falla se usa el intervalo).
  const remote = handypayApiReady() ? await withTimeout(hp.getSubscription(hpSubId), 5000) : null;
  const periodStart = remote?.currentPeriodStart ?? at;
  const periodEnd = remote?.currentPeriodEnd ?? addInterval(periodStart, interval);
  const qty = line === "seats" ? Math.max(1, remote?.quantity ?? (Number(metadataOfQuantity(evt.object)) || sub.hpSeatQty || 1)) : 1;
  const out = await settlePaid(sub, line, { hpSubId, orderNumber: `HP-${co.sessionId ?? evt.id}`, totalCents: co.amountTotalCents ?? 0, quantity: qty, periodStart, periodEnd, paymentRef: co.sessionId, at, customer, currency: co.currency });
  return out === "paid" ? "linked_paid" : out;
}

/** Resolves to null if p takes longer than ms. */
async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let t: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([p.catch(() => null), new Promise<null>((res) => { t = setTimeout(() => res(null), ms); })]);
  } finally {
    if (t) clearTimeout(t);
  }
}

/** Our metadata from an invoice line, if any. */
const metadataOfQuantity = (o: Record<string, unknown>): string | null => {
  const m = o.metadata;
  return m && typeof m === "object" && typeof (m as Record<string, unknown>).quantity === "string" ? ((m as Record<string, unknown>).quantity as string) : null;
};

/**
 * Registra un periodo pagado (idempotente por orderNumber), activa la línea y emite el recibo interno.
 * Lo comparten checkout.session.completed (pagado) e invoice.paid. Si ya existe un pago inicial registrado desde el checkout
 * para esa línea con el mismo monto y periodo, la factura lo ADOPTA (misma fila; no se duplica ni se vuelve a mandar recibo).
 */
async function settlePaid(
  sub0: Sub, line: Line,
  a: { hpSubId: string | null; orderNumber: string; totalCents: number; quantity: number; periodStart: Date; periodEnd: Date; paymentRef: string | null; at: Date; customer?: string | null; currency?: string | null; invoiceQuantity?: number | null },
): Promise<string> {
  let sub = sub0;
  const st = azulStore();
  const interval = sub.interval as BillingInterval;
  if (a.currency && a.currency !== "usd") log.warn({ currency: a.currency }, "handypay: moneda inesperada");
  const wasActive = lineStat(sub, line) === "active";
  const total = a.totalCents;
  let pay: Pay | null = null;
  let adopted = false;
  if (total > 0) {
    const { netCents, itbisCents } = splitItbisIncluded(total);
    const qty = line === "seats" ? Math.max(1, a.quantity) : 0;
    const unit = hpUnitCents(line, interval);
    if (unit !== null && total !== unit * (line === "plan" ? 1 : qty)) log.warn({ subscriptionId: sub.id, line }, "handypay: monto distinto al precio esperado (se registra lo cobrado)");
    // ¿Ya lo registró el checkout (orderNumber HP-cs_…) para este mismo periodo? Entonces la factura lo adopta.
    const prior = a.orderNumber.startsWith("HP-cs_") ? null : (await st.listPayments(sub.id, 50)).find((p) =>
      p.provider === "handypay" && p.providerLine === line && p.kind === "initial" && p.status === "approved" && p.orderNumber.startsWith("HP-cs_") && p.totalCents === total
      && Math.abs(p.periodStart.getTime() - a.periodStart.getTime()) < 2 * DAY) ?? null;
    if (prior) {
      pay = prior;
      adopted = true;
      await st.updatePayment(prior.id, { orderNumber: a.orderNumber, providerRef: a.paymentRef ?? prior.providerRef, periodStart: a.periodStart, periodEnd: a.periodEnd });
    } else {
      pay = await st.createPayment({
        id: randomUUID(), subscriptionId: sub.id, kind: wasActive && !a.orderNumber.startsWith("HP-cs_") ? "renewal" : "initial", orderNumber: a.orderNumber.slice(0, 120), periodStart: a.periodStart, periodEnd: a.periodEnd, interval,
        auxCount: qty, planCents: line === "plan" ? netCents : 0, auxCents: line === "seats" ? netCents : 0, subtotalCents: netCents, itbisCents, totalCents: total, rate: 1,
        status: "approved", paidAt: a.at, currency: "USD", provider: "handypay", providerRef: a.paymentRef, providerLine: line, responseMessage: "Pago aprobado (HandyPay)",
      });
      if (!pay) return "duplicate_invoice"; // ya registrado (idempotente)
    }
  }
  if (!(await isStale(sub, line, a.at))) {
    const forward = line === primaryLine(sub.ownerType) && (!sub.currentPeriodEnd || a.periodEnd > sub.currentPeriodEnd);
    sub = await applyPatch(sub, {
      ...linePatch(line, "active", a.hpSubId ?? undefined),
      ...(line === "seats" && (a.invoiceQuantity ?? a.quantity) ? { hpSeatQty: a.invoiceQuantity ?? a.quantity } : {}),
      ...(a.customer ? { hpCustomerId: a.customer } : {}),
      ...(forward ? { currentPeriodStart: a.periodStart, currentPeriodEnd: a.periodEnd } : {}),
    }, a.at);
    await markApplied(sub, line, a.at);
  }
  if (pay && !adopted) await finalizeReceipt(pay, sub);
  // DoctoresRD's own e-CF for this payment (D1, idempotent per payment; DGII test environment until certified).
  if (pay) await enqueuePlatformEcf(pay, sub, { simulated: /^HP-(cs|in)_sim_/.test(pay.orderNumber) });
  return "paid";
}

/** Webhook: invoice paid, records the payment and extends access. */
async function onInvoicePaid(evt: HpEvent): Promise<string> {
  const r = await resolve(evt.object);
  if (!r) return "unmatched";
  const { sub, line, hpSubId } = r;
  const inv = invoiceOf(evt.object);
  const at = evt.created ?? new Date();
  if (!inv.id) return "no_invoice_id";
  const interval = sub.interval as BillingInterval;
  const periodStart = inv.periodStart ?? at;
  const periodEnd = inv.periodEnd ?? addInterval(periodStart, interval);
  return settlePaid(sub, line, {
    hpSubId, orderNumber: `HP-${inv.id}`, totalCents: inv.amountPaidCents ?? 0, quantity: inv.quantity ?? sub.hpSeatQty ?? 1, periodStart, periodEnd,
    paymentRef: inv.paymentRef, at, currency: inv.currency, invoiceQuantity: line === "seats" ? inv.quantity : null,
  });
}

/** Issues the receipt for a payment. */
async function finalizeReceipt(p: Pay, s: Sub): Promise<void> {
  const inv = issueInvoice(p, null);
  await azulStore().updatePayment(p.id, { receiptNumber: inv.number, invoiceKind: inv.kind });
  const desc = p.providerLine === "seats" ? `Cuentas de auxiliar × ${p.auxCount}` : "Plan de médico DoctoresRD";
  await mail(s.billingEmail, `Pago recibido — DoctoresRD (${inv.number})`,
    `Recibimos tu pago. Gracias.\n\n- ${desc} (${p.interval === "annual" ? "anual" : "mensual"}): ${formatUsdCents(p.totalCents)} (ITBIS incluido)\nNeto: ${formatUsdCents(p.subtotalCents)} · ITBIS (18%): ${formatUsdCents(p.itbisCents)}\nTotal: ${formatUsdCents(p.totalCents)}\n\nPeriodo: ${p.periodStart.toISOString().slice(0, 10)} a ${p.periodEnd.toISOString().slice(0, 10)}\nRecibo interno (no válido como comprobante fiscal): ${inv.number}\n\nDoctoresRD · contacto@doctoresrd.com`,
    "handypay_receipt");
}

/** Webhook: payment failed, marks past due and emails the owner. */
async function onInvoiceFailed(evt: HpEvent): Promise<string> {
  const r = await resolve(evt.object);
  if (!r) return "unmatched";
  const { line, hpSubId } = r;
  let sub = r.sub;
  const at = evt.created ?? new Date();
  const inv = invoiceOf(evt.object);
  const st = azulStore();
  const recorded = await st.createPayment({
    id: randomUUID(), subscriptionId: sub.id, kind: "renewal", orderNumber: `HPF-${evt.id}`.slice(0, 120), periodStart: inv.periodStart ?? at, periodEnd: inv.periodEnd ?? addInterval(at, sub.interval),
    interval: sub.interval, auxCount: line === "seats" ? sub.hpSeatQty : 0, planCents: 0, auxCents: 0, subtotalCents: 0, itbisCents: 0, totalCents: inv.amountPaidCents ?? 0, rate: 1,
    status: "declined", currency: "USD", provider: "handypay", providerRef: inv.paymentRef, providerLine: line, responseMessage: "Cobro rechazado (HandyPay)",
  });
  if (await isStale(sub, line, at)) return "stale";
  const pastDueSince = sub.pastDueSince ?? at;
  sub = await applyPatch(sub, { ...linePatch(line, "past_due", hpSubId ?? undefined), pastDueSince, failedAttempts: sub.failedAttempts + 1 }, new Date());
  await markApplied(sub, line, at);
  if (recorded) await dunningMail(sub);
  return sub.status;
}

/** Past-due email to the owner. */
async function dunningMail(s: Sub): Promise<void> {
  // Un mismo fallo puede llegar como invoice.payment_failed Y como customer.subscription.updated (past_due): un solo aviso.
  const key = `hp-dunned:${s.id}:${s.status}`;
  const prev = (await azulStore().getSetting(key)) as { at?: number } | undefined;
  if (prev?.at && Date.now() - prev.at < 10 * 60_000) return;
  await azulStore().setSetting(key, { at: Date.now() }, null);
  const manage = urls(s.ownerType).manage;
  if (s.status === "suspended") {
    await mail(s.billingEmail, "Tu suscripción de DoctoresRD está suspendida",
      `No logramos cobrar tu suscripción. Tu cuenta queda en modo de solo lectura: puedes consultar y exportar tu información, pero no crear ni editar.\n\nPara reactivarla, actualiza tu tarjeta en “Gestionar pago”:\n${manage}\n\nDoctoresRD · contacto@doctoresrd.com`, "handypay_suspended");
    return;
  }
  const until = new Date((s.pastDueSince ?? new Date()).getTime() + PLAN_PAYMENT_GRACE_DAYS * DAY).toISOString().slice(0, 10);
  await mail(s.billingEmail, "No pudimos cobrar tu suscripción de DoctoresRD",
    `No pudimos cobrar tu suscripción. La pasarela volverá a intentarlo automáticamente.\n\nPara evitar la suspensión (a partir del ${until}), actualiza tu tarjeta en “Gestionar pago”:\n${manage}\n\nSi no logramos el cobro, las funciones de crear y editar se suspenden; podrás seguir consultando y exportando tu información.\n\nDoctoresRD · contacto@doctoresrd.com`, "handypay_dunning");
}

/** customer.subscription.created/updated/deleted y conciliación por GET (mismo camino). */
async function applySubscriptionState(sub: Sub, line: Line, s: HpSubscription, at: Date, deleted: boolean): Promise<string> {
  if (await isStale(sub, line, at)) return "stale";
  const st = deleted ? "canceled" : lineStatus(s.status);
  if (!st) return "unknown_status";
  // Terminal por falta de pago: suspendido (solo lectura), no un "cancelado" limpio.
  if (st === "canceled" && line === primaryLine(sub.ownerType) && (sub.status === "past_due" || sub.status === "suspended")) {
    await azulStore().updateSub(sub.id, { ...linePatch(line, "canceled", s.id ?? undefined), status: "suspended", cancelAtPeriodEnd: false });
    await markApplied(sub, line, at);
    return "suspended";
  }
  if (st === "past_due" && lineStat(sub, line) !== "past_due") {
    // pastDueSince arranca la gracia si aún no lo hizo invoice.payment_failed.
    sub = await azulStore().updateSub(sub.id, { pastDueSince: sub.pastDueSince ?? at });
  }
  const isMain = line === primaryLine(sub.ownerType);
  const forward = isMain && s.currentPeriodEnd && (!sub.currentPeriodEnd || s.currentPeriodEnd > sub.currentPeriodEnd);
  const updated = await applyPatch(sub, {
    ...linePatch(line, st, s.id ?? undefined),
    ...(isMain ? { cancelAtPeriodEnd: !deleted && s.cancelAtPeriodEnd } : {}),
    ...(forward ? { currentPeriodEnd: s.currentPeriodEnd, ...(s.currentPeriodStart ? { currentPeriodStart: s.currentPeriodStart } : {}) } : {}),
    ...(line === "seats" && s.quantity ? { hpSeatQty: s.quantity } : {}),
    ...(s.customerId ? { hpCustomerId: s.customerId } : {}),
  });
  await markApplied(sub, line, at);
  // Fallo de cobro visto solo por el estado de la suscripción (sin invoice.payment_failed): aviso al cliente.
  if (st === "past_due" && lineStat(sub, line) !== "past_due") await dunningMail(updated);
  return updated.status;
}

/** Webhook: subscription updated or deleted. */
async function onSubscriptionEvent(evt: HpEvent, deleted: boolean): Promise<string> {
  const r = await resolve(evt.object);
  if (!r) return "unmatched";
  const s = subscriptionOf(evt.object);
  // Eventos de una suscripción duplicada ya reemplazada no tocan la línea vigente.
  const current = lineSubId(r.sub, r.line);
  if (current && s.id && current !== s.id && LIVE.includes(lineStat(r.sub, r.line) ?? "")) return "not_current";
  return applySubscriptionState(r.sub, r.line, s, evt.created ?? new Date(), deleted);
}

/** Payment by invoice, charge or payment-intent reference. */
async function findPaymentByRef(ref: string): Promise<Pay | null> {
  return (await azulStore().listPayments(undefined, 5000)).find((p) => p.provider === "handypay" && p.providerRef === ref && p.kind !== "refund" && (p.status === "approved" || p.status === "refunded")) ?? null;
}

/** Registra (idempotente) el reembolso de un pago: fila negativa HPR-<ref>, acuse DRD-NC y original "refunded" si es total. */
async function recordRefund(p: Pay, amountCents: number, by: string, fully: boolean): Promise<Pay> {
  const st = azulStore();
  const orderNumber = `HPR-${p.providerRef ?? p.id}`.slice(0, 120);
  const amt = Math.min(Math.abs(amountCents) || p.totalCents, p.totalCents);
  const { netCents, itbisCents } = splitItbisIncluded(amt);
  let r = await st.getPaymentByOrder(orderNumber);
  if (!r) {
    r = await st.createPayment({
      id: randomUUID(), subscriptionId: p.subscriptionId, kind: "refund", orderNumber, periodStart: p.periodStart, periodEnd: p.periodEnd, interval: p.interval, auxCount: p.auxCount,
      planCents: p.planCents ? -netCents : 0, auxCents: p.auxCents ? -netCents : 0, subtotalCents: -netCents, itbisCents: -itbisCents, totalCents: -amt, rate: 1, refundOfId: p.id,
      currency: "USD", provider: "handypay", providerRef: p.providerRef, providerLine: p.providerLine, reference: `por ${by}`.slice(0, 100),
    }) ?? (await st.getPaymentByOrder(orderNumber));
  }
  if (r && r.status !== "approved") {
    r = await st.updatePayment(r.id, { status: "approved", paidAt: new Date(), responseMessage: "Reembolso (HandyPay)" });
    const cn = issueCreditNote(p, r);
    r = await st.updatePayment(r.id, { receiptNumber: cn.number, invoiceKind: cn.kind });
  }
  return fully && p.status !== "refunded" ? st.updatePayment(p.id, { status: "refunded" }) : (await st.getPayment(p.id))!;
}

/** Webhook: charge refunded. */
async function onChargeRefunded(evt: HpEvent): Promise<string> {
  const r = refundOf(evt.object);
  if (!r.paymentRef) return "no_payment_ref";
  const p = await findPaymentByRef(r.paymentRef);
  if (!p) return "unmatched";
  await recordRefund(p, r.amountRefundedCents ?? p.totalCents, "HandyPay", r.fully || (r.amountRefundedCents ?? 0) >= p.totalCents);
  return "refunded";
}

const HANDLERS: Record<string, (e: HpEvent) => Promise<string>> = {
  "checkout.session.completed": onCheckoutCompleted,
  "checkout.session.expired": async (e) => {
    const r = await resolve(e.object);
    if (r) await azulStore().setSetting(`hp-open:${r.sub.id}:${r.line}`, { closedAt: Date.now() }, null);
    return "expired";
  },
  "invoice.paid": onInvoicePaid,
  "invoice.payment_failed": onInvoiceFailed,
  "customer.subscription.created": (e) => onSubscriptionEvent(e, false),
  "customer.subscription.updated": (e) => onSubscriptionEvent(e, false),
  "customer.subscription.deleted": (e) => onSubscriptionEvent(e, true),
  "charge.refunded": onChargeRefunded,
};
/** Event types this service handles; others are acknowledged and ignored. */
export const HANDLED_EVENTS = Object.keys(HANDLERS);

/** Tolerancia de reloj: un evento "del futuro" (> 5 min) se rechaza. Los viejos se aceptan (reintentos) y la idempotencia los cubre. */
const FUTURE_SKEW_MS = 5 * 60_000;

/** Procesa un evento YA verificado (firma) y parseado. Idempotente por id. */
export async function processEvent(raw: unknown, now = new Date()): Promise<WebhookOutcome> {
  const evt = parseEvent(raw);
  if (!evt) return { status: 400, body: { error: "Evento inválido" } };
  if (evt.created && evt.created.getTime() - now.getTime() > FUTURE_SKEW_MS) return { status: 400, body: { error: "Evento con fecha futura" } };
  const handler = HANDLERS[evt.type];
  const events = hpEventStore();
  log.info({ eventId: evt.id, type: evt.type, shape: shapeOf(raw) }, "handypay: evento recibido (forma)");
  const claim = await events.claim(evt.id, evt.type, evt.created);
  if (claim === "duplicate") return { status: 200, body: { received: true, duplicate: true } };
  if (!handler) {
    await events.finish(evt.id, "ignored");
    return { status: 200, body: { received: true, ignored: true } };
  }
  try {
    const key = (metadataOf(evt.object).drdSubscriptionId ?? subscriptionIdOf(evt.object) ?? "hp") as string;
    const result = await withLock(key, () => handler(evt));
    const st = azulStore();
    if (result === "unmatched") {
      // Puede llegar antes que checkout.session.completed: se guarda para reproducirlo al enlazar (y en el cron, 7 días).
      await events.finish(evt.id, "unmatched");
      if (!(await st.getSetting(`hp-unmatched:${evt.id}`))) await st.setSetting(`hp-unmatched:${evt.id}`, { state: "pending", at: Date.now(), raw }, null);
      log.warn({ type: evt.type }, "handypay: evento aún sin suscripción de DoctoresRD (se reintentará)");
    } else {
      await events.finish(evt.id, "processed");
      if (await st.getSetting(`hp-unmatched:${evt.id}`)) await st.setSetting(`hp-unmatched:${evt.id}`, { state: "done", at: Date.now() }, null);
      if (evt.type === "checkout.session.completed" && (result === "linked" || result === "linked_paid")) await replayUnmatched(now);
    }
    return { status: 200, body: { received: true, result } };
  } catch (e) {
    await events.finish(evt.id, "failed", (e as Error).message).catch(() => undefined);
    log.error({ type: evt.type, err: (e as Error).message }, "handypay: error procesando evento");
    return { status: 500, body: { error: "Error procesando el evento" } }; // HandyPay reintenta
  }
}

const UNMATCHED_TTL_MS = 7 * DAY;
let replaying = false;
/** Reprocesa eventos que llegaron antes de poder enlazarlos (orden de entrega no garantizado). */
async function replayUnmatched(now = new Date()): Promise<number> {
  if (replaying) return 0;
  replaying = true;
  let done = 0;
  try {
    const st = azulStore();
    const jobs = (await st.listSettings("hp-unmatched:", true)).map((j) => ({ key: j.key, v: j.value as { at?: number; raw?: unknown } }));
    jobs.sort((a, b) => (a.v.at ?? 0) - (b.v.at ?? 0));
    for (const j of jobs) {
      if (!j.v.raw || now.getTime() - (j.v.at ?? 0) > UNMATCHED_TTL_MS) {
        await st.setSetting(j.key, { state: "expired", at: j.v.at ?? 0 }, null);
        continue;
      }
      const out = await processEvent(j.v.raw, now);
      if (out.body.result && out.body.result !== "unmatched") done++;
    }
  } finally {
    replaying = false;
  }
  return done;
}

// ---------- acciones del dueño ----------

async function ownSub(o: Owner): Promise<Sub> {
  const s = await azulStore().getSub(o.ownerType, o.ownerId);
  if (!s || s.provider !== "handypay") throw new HandypayError("NO_SUBSCRIPTION", 404, "No tienes una suscripción activa.");
  return s;
}
/** Lines that have a live HandyPay subscription. */
const liveLines = (s: Sub): Array<[Line, string]> =>
  (["plan", "seats"] as Line[]).flatMap((l) => (lineSubId(s, l) && LIVE.includes(lineStat(s, l) ?? "") ? [[l, lineSubId(s, l)!] as [Line, string]] : []));

/** Throws when the HandyPay API is not configured. */
function apiOrThrow(): void {
  if (!handypayApiReady()) throw new HandypayError("HANDYPAY_NOT_CONFIGURED", 503, "La gestión de pagos aún no está disponible.");
}

/** Cancels all lines at period end. */
export async function cancelSubscription(o: Owner): Promise<Sub> {
  apiOrThrow();
  const s = await ownSub(o);
  const lines = liveLines(s);
  if (!lines.length) throw new HandypayError("NO_SUBSCRIPTION", 404, "No tienes una suscripción activa.");
  for (const [, id] of lines) await hp.cancelAtPeriodEnd(id);
  // El webhook customer.subscription.updated lo confirma; aquí solo se refleja para la interfaz.
  return azulStore().updateSub(s.id, { cancelAtPeriodEnd: true });
}

/** Undoes a pending cancellation. */
export async function resumeSubscription(o: Owner): Promise<Sub> {
  apiOrThrow();
  const s = await ownSub(o);
  if (!s.cancelAtPeriodEnd) throw new HandypayError("NOT_CANCELING", 409, "La suscripción no está en proceso de cancelación.");
  for (const [, id] of liveLines(s)) await hp.resume(id);
  return azulStore().updateSub(s.id, { cancelAtPeriodEnd: false });
}

/** Portal de HandyPay (actualizar tarjeta, facturas) para la línea principal (o la de auxiliares si es la única). */
export async function portalUrl(o: Owner): Promise<string> {
  apiOrThrow();
  const s = await ownSub(o);
  const id = lineSubId(s, primaryLine(s.ownerType)) ?? s.hpSeatsSubId ?? s.hpPlanSubId;
  if (!id) throw new HandypayError("NO_SUBSCRIPTION", 404, "No tienes una suscripción.");
  return (await hp.createPortalSession(id)).url;
}

/**
 * Asientos = auxiliares activos. Sin cargo a mitad de ciclo (proration "none"): el nuevo número se cobra en la
 * próxima renovación. 0 auxiliares → la línea se cancela al final del periodo. Más asientos sin línea → requiere checkout.
 */
export async function syncSeats(o: Owner): Promise<{ action: "none" | "updated" | "canceled" | "checkout_required"; quantity: number }> {
  const st = azulStore();
  const s = await st.getSub(o.ownerType, o.ownerId);
  const n = await st.countActiveAuxiliares(o.ownerType, o.ownerId);
  if (!s || s.provider !== "handypay") return { action: n > 0 ? "checkout_required" : "none", quantity: n };
  const live = s.hpSeatsSubId && LIVE.includes(s.hpSeatsStatus ?? "");
  if (!live) return { action: n > 0 && (s.ownerType === "institution" || LIVE.includes(s.hpPlanStatus ?? "")) ? "checkout_required" : "none", quantity: n };
  if (!handypayApiReady()) return { action: "none", quantity: s.hpSeatQty };
  if (n === 0) {
    await hp.cancelAtPeriodEnd(s.hpSeatsSubId!);
    if (s.ownerType === "institution") await st.updateSub(s.id, { cancelAtPeriodEnd: true });
    return { action: "canceled", quantity: 0 };
  }
  if (n === s.hpSeatQty) return { action: "none", quantity: n };
  const r = await hp.setQuantity(s.hpSeatsSubId!, Math.min(n, 1000));
  await st.updateSub(s.id, { hpSeatQty: r.quantity ?? n });
  return { action: "updated", quantity: r.quantity ?? n };
}

// ---------- admin ----------

export async function refundPayment(id: string, by: string): Promise<Pay> {
  const st = azulStore();
  const p = await st.getPayment(id);
  if (!p || p.provider !== "handypay" || p.kind === "refund") throw new HandypayError("NOT_REFUNDABLE", 409, "Ese pago no se puede reembolsar.");
  if (p.status === "refunded") return p;
  if (p.status !== "approved" || !p.providerRef) throw new HandypayError("NOT_REFUNDABLE", 409, "Ese pago no tiene referencia de HandyPay para reembolsar.");
  apiOrThrow();
  const orderNumber = `HPR-${p.providerRef}`.slice(0, 120);
  const prior = await st.getPaymentByOrder(orderNumber);
  if (prior?.status === "approved") return (await st.updatePayment(p.id, { status: "refunded" }));
  if (prior?.status === "error") throw new HandypayError("REFUND_UNCERTAIN", 409, "Hay un intento de reembolso con resultado incierto; revísalo en HandyPay antes de reintentar.");
  // Reservar ANTES de llamar a HandyPay: un timeout es incierto y no autoriza otro reembolso.
  const reserved = prior ?? (await st.createPayment({
    id: randomUUID(), subscriptionId: p.subscriptionId, kind: "refund", orderNumber, periodStart: p.periodStart, periodEnd: p.periodEnd, interval: p.interval, auxCount: p.auxCount,
    planCents: -p.planCents, auxCents: -p.auxCents, subtotalCents: -p.subtotalCents, itbisCents: -p.itbisCents, totalCents: -p.totalCents, rate: 1, refundOfId: p.id,
    currency: "USD", provider: "handypay", providerRef: p.providerRef, providerLine: p.providerLine, reference: `por ${by}`.slice(0, 100),
  }));
  if (!reserved) throw new HandypayError("ALREADY_REFUNDED", 409, "Ese pago ya tiene un intento de reembolso.");
  try {
    await hp.createRefund(p.providerRef);
  } catch (e) {
    const code = (e as { code?: string }).code ?? "";
    if (code === "already_refunded") return recordRefund(p, p.totalCents, by, true);
    const definite = e instanceof hp.HandypayApiError && e.httpStatus >= 400 && e.httpStatus < 500;
    await st.updatePayment(reserved.id, definite ? { status: "declined", responseMessage: `Rechazado: ${code}`.slice(0, 200) } : { status: "error", responseMessage: "Resultado incierto: conciliar en HandyPay" });
    if (definite) await st.updatePayment(reserved.id, { orderNumber: `${orderNumber}-X${Date.now().toString(36)}`.slice(0, 120) }); // libera la clave para un reintento
    throw new HandypayError("REFUND_FAILED", 502, "HandyPay no confirmó el reembolso. Revisa el resultado en HandyPay.");
  }
  return recordRefund(p, p.totalCents, by, true);
}

// ---------- cron (solo conciliación) ----------

type ReconcileReport = { checked: number; updated: number; suspended: number; seatChanges: number; errors: number };

/** Hora a hora: GET de cada suscripción, gracia → suspensión, asientos. NUNCA crea cobros. */
export async function reconcile(now = new Date()): Promise<ReconcileReport> {
  const rep: ReconcileReport = { checked: 0, updated: 0, suspended: 0, seatChanges: 0, errors: 0 };
  if (!handypayBillingEnabled() || isFreeMode()) return rep;
  const st = azulStore();
  await replayUnmatched(now).catch(() => undefined);
  for (const s0 of await st.listSubs()) {
    if (s0.provider !== "handypay") continue;
    try {
      let s = s0;
      if (handypayApiReady()) {
        for (const line of ["plan", "seats"] as Line[]) {
          const id = lineSubId(s, line);
          if (!id || lineStat(s, line) === "canceled") continue;
          rep.checked++;
          const remote = await hp.getSubscription(id);
          const before = s.status;
          await withLock(s.id, () => applySubscriptionState(s, line, { ...remote, id }, now, false));
          s = (await st.getSubById(s.id))!;
          if (s.status !== before) rep.updated++;
        }
      }
      const agg = aggregateStatus(s, now);
      if (agg !== s.status) {
        s = await st.updateSub(s.id, { status: agg });
        if (agg === "suspended") {
          rep.suspended++;
          await dunningMail(s);
        }
      }
      if (handypayApiReady() && s.hpSeatsSubId && LIVE.includes(s.hpSeatsStatus ?? "")) {
        const r = await syncSeats({ ownerType: s.ownerType as BillingOwnerType, ownerId: s.ownerId });
        if (r.action === "updated" || r.action === "canceled") rep.seatChanges++;
      }
    } catch (e) {
      rep.errors++;
      log.warn({ subscriptionId: s0.id, err: (e as Error).message }, "handypay: conciliación falló");
    }
  }
  return rep;
}
