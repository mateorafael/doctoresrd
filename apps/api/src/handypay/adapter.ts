/**
 * ÚNICO lugar que interpreta la forma de los objetos de HandyPay.
 *
 * La referencia pública (https://tryhandypay.com/docs/api-reference, API 2025-01-01) documenta las rutas,
 * el sobre { success, data }, la firma X-HandyPay-Signature y el sobre del evento { id, type, created, data },
 * pero NO el contenido de `data` de cada evento ni el cuerpo de GET /subscriptions/:id. HandyPay corre sobre
 * Stripe y reenvía tipos de evento de Stripe, así que aceptamos tanto `data.object` (estilo Stripe) como
 * `data` directo, y leemos los campos con los nombres de Stripe más las variantes camelCase obvias.
 * Ambigüedades abiertas (verificar con la primera entrega real en modo test y ajustar SOLO aquí):
 *  - A1: ¿data = objeto o data.object?
 *  - A2: ¿dónde vienen los metadatos de la sesión en invoice.* / customer.subscription.*? (metadata,
 *        subscription_details.metadata, parent.subscription_details.metadata, lines.data[0].metadata)
 *  - A3: periodo pagado de una factura (period_end vs lines.data[0].period.end) y unidades (segundos Unix).
 *  - A4: referencia de reembolso de una factura (payment_intent vs payments.data[0].payment.payment_intent).
 *  - A5: respuesta de POST /subscription-sessions (url + id) y de GET /subscriptions/:id (status, quantity,
 *        cancel_at_period_end, current_period_end en raíz o en items.data[0]).
 *  - A6: montos en centavos (amount_paid / amount_due / amount_refunded) y moneda en minúsculas.
 */
type J = Record<string, unknown>;
/** Value as a plain object, or null. */
const obj = (v: unknown): J | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as J) : null);
/** Non-empty string or null. */
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
/** Finite number (or numeric string) or null. */
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
/** First value that is not null/undefined. */
const first = <T>(...vals: Array<T | null | undefined>): T | null => vals.find((v) => v !== null && v !== undefined) ?? null;
/** Id of a value that is either an id string or an expanded object. */
const idOf = (v: unknown): string | null => str(v) ?? str(obj(v)?.id);
/** First line item of an invoice-like object. */
const firstLine = (o: J): J | null => obj((obj(o.lines)?.data as unknown[] | undefined)?.[0]);
/** Unix seconds → Date. */
const unixDate = (v: unknown): Date | null => {
  const n = num(v);
  if (n === null || n <= 0) return null;
  return new Date(n < 1e12 ? n * 1000 : n); // A3: segundos Unix (Stripe); tolera milisegundos
};

/** Normalized HandyPay (Stripe Connect) webhook event. */
export type HpEvent = { id: string; type: string; created: Date | null; object: J };

/** Sobre documentado { id, type, created, data }. A1: objeto en data.object o en data. */
export function parseEvent(raw: unknown): HpEvent | null {
  const e = obj(raw);
  const id = str(e?.id), type = str(e?.type), data = obj(e?.data);
  if (!e || !id || !type || !data) return null;
  return { id, type, created: unixDate(e.created), object: obj(data.object) ?? data };
}

/** Our metadata on HandyPay objects (which subscription/owner and plan vs. seats line). */
export type HpMeta = { drdSubscriptionId: string | null; ownerType: string | null; ownerId: string | null; line: "plan" | "seats" | null; interval: string | null };

/** A2: metadatos de DoctoresRD, buscados donde Stripe/HandyPay los suelen dejar. */
export function metadataOf(o: J): HpMeta {
  const candidates = [
    obj(o.metadata),
    obj(obj(o.subscription_details)?.metadata),
    obj(obj(obj(o.parent)?.subscription_details)?.metadata),
    obj(firstLine(o)?.metadata),
    obj(obj(o.subscription)?.metadata),
  ].filter((x): x is J => !!x && Object.keys(x).length > 0);
  const pick = (k: string) => first(...candidates.map((c) => str(c[k])));
  const line = pick("line");
  return { drdSubscriptionId: pick("drdSubscriptionId"), ownerType: pick("ownerType"), ownerId: pick("ownerId"), line: line === "plan" || line === "seats" ? line : null, interval: pick("interval") };
}

/** Id de suscripción HandyPay al que pertenece el objeto (factura, sesión o la propia suscripción). */
export function subscriptionIdOf(o: J): string | null {
  if (str(o.object) === "subscription" || (str(o.id)?.startsWith("sub_") ?? false)) return str(o.id);
  return first(
    idOf(o.subscription),
    str(obj(obj(o.parent)?.subscription_details)?.subscription),
    str(obj(o.subscription_details)?.subscription),
    str(firstLine(o)?.subscription),
  );
}

/** Checkout session id of an event object. */
export function sessionIdOf(o: J): string | null {
  const id = str(o.id);
  return id && id.startsWith("cs_") ? id : str(o.session_id) ?? str(o.checkout_session);
}

/** Customer id of an event object. */
export function customerIdOf(o: J): string | null {
  return idOf(o.customer);
}

/** A4: referencia para POST /refunds (payment_intent) y para casar charge.refunded. */
function paymentRefOf(o: J): string | null {
  const payments = (obj(o.payments)?.data as unknown[] | undefined)?.map(obj) ?? [];
  return first(
    idOf(o.payment_intent),
    ...payments.map((p) => idOf(obj(p?.payment)?.payment_intent)),
  );
}

type HpInvoice = {
  id: string | null; subscriptionId: string | null; amountPaidCents: number | null; currency: string | null;
  periodStart: Date | null; periodEnd: Date | null; paymentRef: string | null; customerId: string | null; quantity: number | null; meta: HpMeta;
};

/** A3/A6: factura (invoice.paid / invoice.payment_failed). */
export function invoiceOf(o: J): HpInvoice {
  const line = firstLine(o);
  const lp = obj(line?.period);
  return {
    id: str(o.id),
    subscriptionId: subscriptionIdOf(o),
    amountPaidCents: first(num(o.amount_paid), num(o.amountPaid), num(o.amount_due), num(o.total)),
    currency: str(o.currency)?.toLowerCase() ?? null,
    // Stripe: period_start/period_end de la factura son del ciclo ANTERIOR en suscripciones; la línea trae el periodo pagado.
    periodStart: first(unixDate(lp?.start), unixDate(o.period_start)),
    periodEnd: first(unixDate(lp?.end), unixDate(o.period_end)),
    paymentRef: paymentRefOf(o),
    customerId: customerIdOf(o),
    quantity: num(line?.quantity),
    meta: metadataOf(o),
  };
}

/** HandyPay subscription fields we use. */
export type HpSubscription = {
  id: string | null; status: string | null; cancelAtPeriodEnd: boolean; currentPeriodEnd: Date | null; currentPeriodStart: Date | null;
  quantity: number | null; customerId: string | null; meta: HpMeta;
};

/** A5: suscripción (customer.subscription.* y GET /subscriptions/:id). */
export function subscriptionOf(o: J): HpSubscription {
  const item = obj((obj(o.items)?.data as unknown[] | undefined)?.[0]);
  return {
    id: str(o.id),
    status: str(o.status),
    cancelAtPeriodEnd: o.cancel_at_period_end === true || o.cancelAtPeriodEnd === true,
    currentPeriodEnd: first(unixDate(o.current_period_end), unixDate(item?.current_period_end), unixDate(o.currentPeriodEnd)),
    currentPeriodStart: first(unixDate(o.current_period_start), unixDate(item?.current_period_start)),
    quantity: first(num(o.quantity), num(item?.quantity)),
    customerId: customerIdOf(o),
    meta: metadataOf(o),
  };
}

/** Normalizes a subscription API response. */
export function subscriptionFromResponse(data: unknown): HpSubscription {
  const o = obj(data) ?? {};
  return subscriptionOf(obj(o.subscription) ?? o);
}

type HpCheckout = { sessionId: string | null; paid: boolean; amountTotalCents: number | null; currency: string | null };

/** A5/A6: checkout.session.completed. payment_status "paid" | "no_payment_required" = cobrado (comprobado en GET /payment-sessions/:id). */
export function checkoutOf(o: J): HpCheckout {
  const ps = str(o.payment_status) ?? str(o.paymentStatus);
  return { sessionId: sessionIdOf(o), paid: ps === "paid" || ps === "no_payment_required", amountTotalCents: first(num(o.amount_total), num(o.amountTotal)), currency: str(o.currency)?.toLowerCase() ?? null };
}

/** A checkout or portal session. */
export type HpSession = { id: string | null; url: string };

/** A5: POST /subscription-sessions → { url, id }. Solo se acepta una URL https. */
export function sessionFromResponse(data: unknown): HpSession {
  const o = obj(data) ?? {};
  const url = first(str(o.url), str(o.checkout_url), str(obj(o.session)?.url));
  if (!url || !/^https:\/\//.test(url)) throw Object.assign(new Error("HandyPay: sesión sin URL"), { code: "bad_response" });
  return { id: first(str(o.id), str(o.session_id), str(obj(o.session)?.id)), url };
}

/** charge.refunded: payment_intent del cobro y total reembolsado (A4/A6). */
export function refundOf(o: J): { paymentRef: string | null; amountRefundedCents: number | null; fully: boolean } {
  const amount = num(o.amount), refunded = num(o.amount_refunded);
  return { paymentRef: first(idOf(o.payment_intent), str(o.id)?.startsWith("pi_") ? str(o.id) : null), amountRefundedCents: refunded, fully: o.refunded === true || (amount !== null && refunded !== null && refunded >= amount) };
}

/** Estado de Stripe/HandyPay → estado de línea de DoctoresRD. */
export function lineStatus(s: string | null): "active" | "past_due" | "canceled" | "pending" | null {
  switch (s) {
    case "active":
    case "trialing":
      return "active";
    case "past_due":
    case "unpaid":
      return "past_due";
    case "canceled":
    case "incomplete_expired":
      return "canceled";
    case "incomplete":
      return "pending";
    default:
      return null;
  }
}

const SAFE_SCALARS = new Set(["status", "payment_status", "billing_reason", "currency", "mode", "object", "cancel_at_period_end", "quantity", "amount_total", "amount_paid", "amount_due", "amount", "amount_refunded", "interval", "interval_count"]);

/**
 * Forma del evento para diagnóstico (A1–A6) en los logs: rutas y tipos, y solo unos escalares sin datos personales
 * (estado, moneda, montos). Nunca valores de correo, nombre, tarjeta, ids de cliente ni metadatos.
 */
export function shapeOf(v: unknown, depth = 0, path = "", out: string[] = []): string[] {
  if (out.length > 120) return out;
  if (Array.isArray(v)) {
    out.push(`${path}:array(${v.length})`);
    if (v.length && depth < 5) shapeOf(v[0], depth + 1, `${path}[0]`, out);
  } else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v as J)) {
      if (k === "metadata") { out.push(`${path}.metadata:{${Object.keys((x as J) ?? {}).slice(0, 20).join(",")}}`); continue; }
      if (depth < 5) shapeOf(x, depth + 1, path ? `${path}.${k}` : k, out);
    }
  } else {
    const leaf = path.split(".").pop() ?? path;
    out.push(`${path}:${v === null ? "null" : typeof v}${SAFE_SCALARS.has(leaf) ? `=${String(v).slice(0, 40)}` : ""}`);
  }
  return out;
}
