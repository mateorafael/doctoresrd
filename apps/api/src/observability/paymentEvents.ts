/**
 * Maps the billing PaymentEvent log (logPaymentEvent) onto Registro events, so
 * every payment / webhook / subscription change shows up for the admin without
 * touching each billing code path.
 */
import type { EventLevel, EventType } from "@doctoresrd/shared";
import { getDoctor } from "../data/fake";
import { recordEvent } from "./events";

type Mapped = { type: EventType; level?: EventLevel; summary: string } | null;

/** Doctor label for event text. */
function who(doctorId: string | null | undefined): string {
  if (!doctorId) return "médico desconocido";
  return getDoctor(doctorId)?.name ?? doctorId;
}

/** Plan name in Spanish. */
function planEs(plan: unknown): string {
  return plan === "yearly" ? "anual" : plan === "monthly" ? "mensual" : "";
}

/** Maps a payment webhook to an admin event. */
export function mapPaymentEvent(
  type: string,
  doctorId: string | null | undefined,
  payload: Record<string, unknown>
): Mapped[] {
  const name = who(doctorId);
  const kind = payload.kind as string | undefined;
  switch (type) {
    case "checkout.session.created":
      return [
        {
          type: "payment.checkout_started",
          summary:
            kind === "boost"
              ? `${name} abrió el pago del impulso (Stripe)`
              : `${name} abrió el pago del plan ${planEs(payload.plan)} (Stripe)`.replace("  ", " "),
        },
      ];
    case "fake.subscribe":
      return [
        {
          type: "payment.succeeded",
          summary: `Plan ${planEs(payload.plan)} activado para ${name} (modo de prueba, sin cobro)`.replace("  ", " "),
        },
        { type: "subscription.status_changed", summary: `Suscripción de ${name}: activa` },
      ];
    case "fake.boost":
      return [{ type: "boost.purchased", summary: `${name} compró un impulso de 3 días (modo de prueba)` }];
    case "checkout.session.completed": {
      const out: Mapped[] = [
        {
          type: "payment.succeeded",
          summary:
            kind === "boost"
              ? `Pago del impulso recibido de ${name}`
              : `Pago del plan recibido de ${name}`,
        },
      ];
      if (kind === "boost") out.push({ type: "boost.purchased", summary: `${name} compró un impulso de 3 días` });
      if (payload.note === "duplicate_subscription_needs_refund") {
        out.push({
          type: "payment.failed",
          level: "error",
          summary: `${name} pagó una segunda suscripción: cancélala y reembolsa en Stripe`,
        });
      }
      return out;
    }
    case "checkout.session.completed.unpaid":
      return [{ type: "payment.failed", summary: `Pago no completado por ${name} (Stripe: sin pagar)` }];
    case "checkout.session.completed.missing_doctor":
    case "checkout.session.completed.doctor_not_found":
    case "invoice.paid.doctor_not_found":
    case "invoice.payment_failed.doctor_not_found":
      return [
        {
          type: "webhook.received",
          level: "error",
          summary: `Stripe avisó un pago (${type.split(".").slice(0, 2).join(".")}) pero no encontramos al médico`,
        },
      ];
    case "checkout.session.completed.duplicate_ignored":
    case "webhook.duplicate_ignored":
      return [{ type: "webhook.received", summary: `Webhook de Stripe repetido (ignorado)` }];
    case "checkout.session.completed.duplicate_subscription":
      return []; // reported with checkout.session.completed
    case "invoice.paid":
      return [{ type: "payment.succeeded", summary: `Renovación pagada por ${name}` }];
    case "invoice.paid.subscription_ended":
    case "invoice.paid.other_subscription":
    case "invoice.payment_failed.ignored":
      return [{ type: "webhook.received", level: "warn", summary: `Aviso de Stripe ignorado para ${name} (${type})` }];
    case "invoice.payment_failed":
      return [
        {
          type: "payment.failed",
          summary: `Falló el cobro de la renovación de ${name}; perfil en período de gracia`,
        },
        { type: "subscription.status_changed", summary: `Suscripción de ${name}: pago atrasado` },
      ];
    case "verification.submitted":
      return [{ type: "verification.submitted", summary: `${name} envió su exequátur a revisión` }];
    case "fake.subscription.cancel":
    case "stripe.subscription.cancel":
      return [
        { type: "subscription.status_changed", summary: `${name} canceló su plan (sigue activo hasta fin del período)` },
      ];
    case "fake.subscription.reactivate":
    case "stripe.subscription.reactivate":
      return [{ type: "subscription.status_changed", summary: `${name} reactivó su plan` }];
    case "subscription.lapsed":
      return [
        { type: "subscription.status_changed", summary: `El plan de ${name} terminó; perfil oculto` },
      ];
    case "customer.subscription.updated":
      return [
        {
          type: "subscription.status_changed",
          summary: `Stripe actualizó la suscripción de ${name}${payload.subscriptionStatus ? `: ${String(payload.subscriptionStatus)}` : ""}`,
        },
      ];
    case "admin.verification.approve":
    case "admin.verification.reject":
      return []; // recorded as admin.action by the admin route
    default:
      if (type.startsWith("webhook.")) {
        return [{ type: "webhook.received", summary: `Webhook de Stripe recibido: ${type.slice("webhook.".length)}` }];
      }
      if (type === "customer.subscription.deleted") {
        return [{ type: "subscription.status_changed", summary: `Stripe terminó la suscripción de ${name}; perfil oculto` }];
      }
      if (type.startsWith("customer.subscription.deleted.")) {
        return [
          { type: "webhook.received", level: "warn", summary: `Cancelación de Stripe ignorada para ${name} (${type})` },
        ];
      }
      if (type.startsWith("customer.subscription.updated.")) {
        return [
          { type: "webhook.received", level: "warn", summary: `Actualización de Stripe ignorada para ${name} (${type})` },
        ];
      }
      return [];
  }
}

/** Records a payment event. */
export function recordPaymentEvent(input: {
  doctorId?: string | null;
  stripeEventId?: string | null;
  type: string;
  payload?: unknown;
}): void {
  const payload = (input.payload && typeof input.payload === "object" ? input.payload : {}) as Record<string, unknown>;
  for (const m of mapPaymentEvent(input.type, input.doctorId, payload)) {
    if (!m) continue;
    recordEvent({
      type: m.type,
      level: m.level,
      summary: m.summary,
      doctorId: input.doctorId ?? null,
      details: { billingEvent: input.type, stripeEventId: input.stripeEventId ?? null, ...payload },
    });
  }
}
