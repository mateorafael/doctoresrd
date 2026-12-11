/**
 * Payment policy pages.
 */
import { LegalPage } from "../components/LegalDoc";
import { DELIVERY_POLICY_MD, PAYMENT_SECURITY_MD, PRICING_CLAUSES_MD, REFUND_POLICY_MD } from "../legal/pagos";
import { useSeo } from "../seo/useSeo";
import { paymentPolicyMeta } from "../seo/content";

/** Refund policy page. */
export function RefundPolicyPage() {
  useSeo(paymentPolicyMeta("/reembolsos", "Política de Reembolso y Cancelación", "Cómo cancelar su suscripción de DoctoresRD y cuándo procede un reembolso."));
  return <LegalPage md={REFUND_POLICY_MD} />;
}

/** Payment security page. */
export function PaymentSecurityPage() {
  useSeo(paymentPolicyMeta("/seguridad-pagos", "Política de Seguridad de Pagos", "Cómo protegemos sus pagos con tarjeta: procesados por una pasarela de pago segura, sin guardar datos de tarjeta en DoctoresRD."));
  return <LegalPage md={PAYMENT_SECURITY_MD} />;
}

/** Delivery policy page. */
export function DeliveryPolicyPage() {
  useSeo(paymentPolicyMeta("/entrega", "Política de Entrega", "DoctoresRD es un servicio digital: activación inmediata al aprobarse el pago."));
  return <LegalPage md={DELIVERY_POLICY_MD} />;
}

/** Pricing clauses page. */
export function PricingClausesPage() {
  useSeo(paymentPolicyMeta("/terminos-pagos", "Cláusulas de Precios y Renovación", "Precios, ITBIS, moneda, renovación automática y cancelación de las suscripciones de DoctoresRD."));
  return <LegalPage md={PRICING_CLAUSES_MD} />;
}
