/**
 * Payment policies with the business identity filled in.
 */
import { BUSINESS, fillBusinessTokens } from "../utils/business";
import { DELIVERY_POLICY_MD_RAW, PAYMENT_SECURITY_MD_RAW, PRICING_CLAUSES_MD_RAW, REFUND_POLICY_MD_RAW } from "./pagosRaw";

/** Refund policy. */
export const REFUND_POLICY_MD = fillBusinessTokens(REFUND_POLICY_MD_RAW, BUSINESS);
/** Payment security policy. */
export const PAYMENT_SECURITY_MD = fillBusinessTokens(PAYMENT_SECURITY_MD_RAW, BUSINESS);
/** Delivery policy. */
export const DELIVERY_POLICY_MD = fillBusinessTokens(DELIVERY_POLICY_MD_RAW, BUSINESS);
/** Pricing clauses. */
export const PRICING_CLAUSES_MD = fillBusinessTokens(PRICING_CLAUSES_MD_RAW, BUSINESS);

/** Rutas públicas de las políticas de pago (footer, /precios, checkout). */
export const PAYMENT_POLICY_LINKS = [
  { path: "/terminos-pagos", label: "Precios y renovación" },
  { path: "/reembolsos", label: "Reembolsos y cancelación" },
  { path: "/seguridad-pagos", label: "Seguridad de pagos" },
  { path: "/entrega", label: "Política de entrega" },
] as const;

/** Documentos que cambiaron desde LEGAL_VERSION 1.5 (1.6 añade la privacidad, el consentimiento y los términos de proveedores) (los lista el aviso de nueva aceptación; mantener al subir la versión). */
export const LEGAL_CHANGED_DOCS = [
  { path: "/privacidad", label: "Política de Privacidad (v1.6)" },
  { path: "/consentimiento", label: "Consentimiento del Paciente (v1.4)" },
  { path: "/terminos-proveedores", label: "Términos para Proveedores (v1.2)" },
  { path: "/terminos-pagos", label: "Cláusulas de Precios y Renovación (v1.3)" },
  { path: "/reembolsos", label: "Política de Reembolso y Cancelación (v1.3)" },
  { path: "/seguridad-pagos", label: "Política de Seguridad de Pagos (v1.3)" },
  { path: "/entrega", label: "Política de Entrega (v1.3)" },
] as const;
