import { BUSINESS, fillBusinessTokens } from "../utils/business";
import { DELIVERY_POLICY_MD_RAW, PAYMENT_SECURITY_MD_RAW, PRICING_CLAUSES_MD_RAW, REFUND_POLICY_MD_RAW } from "./pagosRaw";

export const REFUND_POLICY_MD = fillBusinessTokens(REFUND_POLICY_MD_RAW, BUSINESS);
export const PAYMENT_SECURITY_MD = fillBusinessTokens(PAYMENT_SECURITY_MD_RAW, BUSINESS);
export const DELIVERY_POLICY_MD = fillBusinessTokens(DELIVERY_POLICY_MD_RAW, BUSINESS);
export const PRICING_CLAUSES_MD = fillBusinessTokens(PRICING_CLAUSES_MD_RAW, BUSINESS);

/** Rutas públicas de las políticas de pago (footer, /precios, checkout). */
export const PAYMENT_POLICY_LINKS = [
  { path: "/terminos-pagos", label: "Precios y renovación" },
  { path: "/reembolsos", label: "Reembolsos y cancelación" },
  { path: "/seguridad-pagos", label: "Seguridad de pagos" },
  { path: "/entrega", label: "Política de entrega" },
] as const;
