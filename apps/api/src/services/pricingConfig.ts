/**
 * Precios AZUL: tasa USD→DOP (BCRD) y meses del plan anual. Prioridad:
 * override del admin (persistido, ver azul/settings) > env (USD_DOP_RATE, USD_DOP_RATE_DATE,
 * ANNUAL_MONTHS) > valores por defecto de @doctoresrd/shared.
 */
import {
  ANNUAL_MONTHS_DEFAULT,
  USD_DOP_RATE_DATE_DEFAULT,
  USD_DOP_RATE_DEFAULT,
  businessInfo,
  type BusinessInfo,
  type PricingConfig,
  type RateSource,
} from "@doctoresrd/shared";

let override: Partial<PricingConfig> | null = null;

export function setPricingOverride(o: Partial<PricingConfig> | null): void {
  override = o;
}

function num(v: string | undefined, d: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
}

export function getPricingConfig(): PricingConfig {
  const base: PricingConfig = {
    rate: num(process.env.USD_DOP_RATE, USD_DOP_RATE_DEFAULT),
    rateDate: /^\d{4}-\d{2}-\d{2}$/.test(process.env.USD_DOP_RATE_DATE ?? "") ? process.env.USD_DOP_RATE_DATE! : USD_DOP_RATE_DATE_DEFAULT,
    annualMonths: ANNUAL_MONTHS_DEFAULT,
  };
  return { ...base, ...(override ?? {}) };
}

/**
 * Origen de la tasa vigente: "admin" (fijada en /admin/pagos), "env" (USD_DOP_RATE + USD_DOP_RATE_DATE) o
 * "default" (valor de respaldo del código). Solo una tasa fijada (admin/env) se publica como equivalente en RD$.
 */
export function getRateSource(): RateSource {
  if (override && Number(override.rate) > 0) return "admin";
  const r = Number(process.env.USD_DOP_RATE);
  if (Number.isFinite(r) && r > 0 && /^\d{4}-\d{2}-\d{2}$/.test(process.env.USD_DOP_RATE_DATE ?? "")) return "env";
  return "default";
}

/** RNC visible solo si PUBLIC_RNC tiene valor (vacío/sin definir = se omite). */
export function getBusinessInfo(): BusinessInfo {
  return businessInfo(process.env.PUBLIC_RNC);
}
