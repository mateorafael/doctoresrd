/**
 * Business identity (legal owner "Rafael Mateo") and policy tokens.
 */
import {
  ANNUAL_MONTHS_DEFAULT,
  USD_DOP_RATE_DATE_DEFAULT,
  USD_DOP_RATE_DEFAULT,
  businessInfo,
  type PricingConfig,
} from "../../../../packages/shared/src/business";

export * from "../../../../packages/shared/src/business";

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};

/** VITE_RNC visible solo si VITE_PUBLIC_RNC tiene valor (vacío/sin definir = se omite). */
export const BUSINESS = businessInfo(env.VITE_PUBLIC_RNC);

/** Number from an env var, or the default. */
function num(v: string | undefined, d: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
}

/** Respaldo de build; /precios lo reemplaza con GET /billing/pricing (tasa configurable por el admin). */
export const PRICING_FALLBACK: PricingConfig = {
  rate: num(env.VITE_USD_DOP_RATE, USD_DOP_RATE_DEFAULT),
  rateDate: env.VITE_USD_DOP_RATE_DATE || USD_DOP_RATE_DATE_DEFAULT,
  annualMonths: ANNUAL_MONTHS_DEFAULT,
};
