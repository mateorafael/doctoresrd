/**
 * Cliente HTTP de HandyPay (https://tryhandypay.com/docs/api-reference). Transporte inyectable para pruebas.
 * Nunca registra la llave ni datos de tarjeta (HandyPay aloja el checkout; aquí no pasa ninguna tarjeta).
 * Respuesta: sobre { success, data, request_id } o { success:false, error:{ code, message } }.
 */
import { isDemoMode } from "../config/demoMode";
import { getHandypayConfig, handypayApiReady, type HandypayConfig } from "./config";
import { sessionFromResponse, subscriptionFromResponse, type HpSession, type HpSubscription } from "./adapter";

type HpRequest = { method: "GET" | "POST" | "PATCH" | "DELETE"; path: string; body?: Record<string, unknown> };
/** Raw HTTP response. */
export type HpResponse = { status: number; json: unknown };
/** HTTP transport (replaceable in tests). */
export type HpTransport = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<HpResponse>;

/** HandyPay API error with HTTP status. */
export class HandypayApiError extends Error {
  constructor(public code: string, public httpStatus: number, message: string) {
    super(message);
  }
}

/** Default transport using fetch. */
const fetchTransport: HpTransport = async (url, init) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const r = await fetch(url, { ...init, signal: ctrl.signal });
    let json: unknown = null;
    try {
      json = await r.json();
    } catch {
      json = null;
    }
    return { status: r.status, json };
  } finally {
    clearTimeout(t);
  }
};

let transport: HpTransport = fetchTransport;
/** Test hook: replaces the transport. */
export function setHandypayTransportForTests(t: HpTransport | null): void {
  transport = t ?? fetchTransport;
}

/** Calls the HandyPay API with the configured key. */
export async function hpCall<T = unknown>(req: HpRequest, cfg: HandypayConfig = getHandypayConfig()): Promise<T> {
  if (isDemoMode()) throw new HandypayApiError("demo_mode", 503, "HandyPay no está disponible en el modo demo.");
  if (!handypayApiReady(cfg)) throw new HandypayApiError("not_configured", 503, "HandyPay no está configurado.");
  const headers: Record<string, string> = { Authorization: `Bearer ${cfg.apiKey}`, Accept: "application/json" };
  if (req.body) headers["Content-Type"] = "application/json";
  const res = await transport(`${cfg.apiBase}${req.path}`, { method: req.method, headers, ...(req.body ? { body: JSON.stringify(req.body) } : {}) });
  const env = (res.json ?? {}) as { success?: boolean; data?: unknown; error?: { code?: string; message?: string } };
  if (res.status >= 400 || env.success === false) {
    const code = env.error?.code ?? `http_${res.status}`;
    throw new HandypayApiError(code, res.status, `HandyPay: ${code}`); // sin cuerpo ni llaves en el mensaje
  }
  return (env.data ?? env) as T;
}

/** Metadatos que viajan con la suscripción y vuelven en los webhooks (docs: "echoed on webhooks"). */
type HpMetadata = { drdSubscriptionId: string; ownerType: string; ownerId: string; line: "plan" | "seats"; plan: string; interval: string; quantity: string };

/** POST /subscription-sessions, forma inline (amount_cents + currency + interval). */
export async function createSubscriptionSession(a: {
  amountCents: number; interval: "monthly" | "annual"; name: string; quantity: number; customerEmail?: string | null;
  successUrl: string; cancelUrl: string; metadata: HpMetadata;
}): Promise<HpSession> {
  const data = await hpCall({
    method: "POST", path: "/subscription-sessions",
    body: {
      amount_cents: a.amountCents, currency: "usd", interval: a.interval === "annual" ? "year" : "month", interval_count: 1,
      name: a.name, quantity: a.quantity, ...(a.customerEmail ? { customer_email: a.customerEmail } : {}),
      success_url: a.successUrl, cancel_url: a.cancelUrl, metadata: a.metadata,
    },
  });
  return sessionFromResponse(data);
}

/** Fetches a subscription. */
export async function getSubscription(id: string): Promise<HpSubscription> {
  return subscriptionFromResponse(await hpCall({ method: "GET", path: `/subscriptions/${encodeURIComponent(id)}` }));
}

/** Sets a subscription to cancel at period end. */
export async function cancelAtPeriodEnd(id: string): Promise<HpSubscription> {
  return subscriptionFromResponse(await hpCall({ method: "POST", path: `/subscriptions/${encodeURIComponent(id)}/cancel` }));
}

/** Undoes a pending cancellation. */
export async function resume(id: string): Promise<HpSubscription> {
  return subscriptionFromResponse(await hpCall({ method: "POST", path: `/subscriptions/${encodeURIComponent(id)}/resume` }));
}

/** Asientos: proration_behavior "none" → el nuevo número se cobra en la próxima renovación (Cláusula 2), nunca un cargo extra a mitad de ciclo. */
export async function setQuantity(id: string, quantity: number): Promise<HpSubscription> {
  return subscriptionFromResponse(await hpCall({ method: "PATCH", path: `/subscriptions/${encodeURIComponent(id)}/quantity`, body: { quantity, proration_behavior: "none" } }));
}

/** Opens a customer portal session (update card, invoices). */
export async function createPortalSession(id: string): Promise<{ url: string }> {
  const d = (await hpCall({ method: "POST", path: `/subscriptions/${encodeURIComponent(id)}/portal-session` })) as { url?: unknown };
  if (typeof d?.url !== "string" || !/^https:\/\//.test(d.url)) throw new HandypayApiError("bad_response", 502, "HandyPay: portal sin URL");
  return { url: d.url };
}

/** POST /refunds con payment_intent (pi_…) o session_id (cs_…); sin amount = reembolso total. */
export async function createRefund(ref: string, reason: "requested_by_customer" | "duplicate" = "requested_by_customer"): Promise<{ id: string | null; status: string | null }> {
  const body: Record<string, unknown> = ref.startsWith("cs_") ? { session_id: ref, reason } : { payment_intent: ref, reason };
  const d = (await hpCall({ method: "POST", path: "/refunds", body })) as { id?: unknown; status?: unknown };
  return { id: typeof d?.id === "string" ? d.id : null, status: typeof d?.status === "string" ? d.status : null };
}
