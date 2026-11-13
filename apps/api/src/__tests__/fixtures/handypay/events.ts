/** Fixtures de webhooks HandyPay (forma estilo Stripe dentro del sobre documentado { id, type, created, data }). */
export type Meta = { drdSubscriptionId: string; ownerType: string; ownerId: string; line: "plan" | "seats"; interval?: string };
let seq = 0;
export const evtId = () => `evt_test_${++seq}_${Date.now().toString(36)}`;
const unix = (d: Date) => Math.floor(d.getTime() / 1000);

export function checkoutCompleted(a: { sessionId: string; subId: string; meta?: Meta; at?: Date; customer?: string; amount?: number; paymentStatus?: string }) {
  return { id: evtId(), type: "checkout.session.completed", created: unix(a.at ?? new Date()), data: { object: { id: a.sessionId, object: "checkout.session", mode: "subscription", subscription: a.subId, customer: a.customer ?? "cus_test_1", payment_status: a.paymentStatus ?? "paid", ...(a.amount !== undefined ? { amount_total: a.amount, currency: "usd" } : {}), metadata: a.meta ?? {} } } };
}
export function invoicePaid(a: { invoiceId: string; subId: string; amount: number; meta?: Meta; at?: Date; start?: Date; end?: Date; pi?: string; quantity?: number; flat?: boolean }) {
  const start = a.start ?? a.at ?? new Date();
  const end = a.end ?? new Date(start.getTime() + 30 * 86_400_000);
  const object = {
    id: a.invoiceId, object: "invoice", subscription: a.subId, amount_paid: a.amount, currency: "usd", payment_intent: a.pi ?? `pi_${a.invoiceId}`, customer: "cus_test_1",
    subscription_details: { metadata: a.meta ?? {} },
    lines: { data: [{ period: { start: unix(start), end: unix(end) }, quantity: a.quantity ?? 1 }] },
  };
  // flat: algunos proveedores envían el objeto directamente en data (ambigüedad A1).
  return { id: evtId(), type: "invoice.paid", created: unix(a.at ?? new Date()), data: a.flat ? object : { object } };
}
export function invoiceFailed(a: { invoiceId: string; subId: string; amount: number; meta?: Meta; at?: Date }) {
  return { id: evtId(), type: "invoice.payment_failed", created: unix(a.at ?? new Date()), data: { object: { id: a.invoiceId, object: "invoice", subscription: a.subId, amount_due: a.amount, amount_paid: 0, currency: "usd", subscription_details: { metadata: a.meta ?? {} } } } };
}
export function subscriptionEvent(type: "created" | "updated" | "deleted", a: { subId: string; status: string; meta?: Meta; at?: Date; cancelAtPeriodEnd?: boolean; periodEnd?: Date; quantity?: number }) {
  return {
    id: evtId(), type: `customer.subscription.${type}`, created: unix(a.at ?? new Date()),
    data: { object: { id: a.subId, object: "subscription", status: a.status, cancel_at_period_end: a.cancelAtPeriodEnd ?? false, customer: "cus_test_1", metadata: a.meta ?? {},
      items: { data: [{ quantity: a.quantity ?? 1, current_period_end: a.periodEnd ? unix(a.periodEnd) : undefined }] } } },
  };
}
export function chargeRefunded(a: { pi: string; amount: number; refunded?: number; at?: Date }) {
  return { id: evtId(), type: "charge.refunded", created: unix(a.at ?? new Date()), data: { object: { id: `ch_${a.pi}`, object: "charge", payment_intent: a.pi, amount: a.amount, amount_refunded: a.refunded ?? a.amount, refunded: (a.refunded ?? a.amount) >= a.amount } } };
}
