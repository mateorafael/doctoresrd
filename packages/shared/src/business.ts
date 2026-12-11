/**
 * Datos públicos del comercio y precios de suscripción (cobro con AZUL).
 * Una sola fuente para la web (footer, /contacto, /precios, políticas) y la API.
 *
 * RNC: solo se muestra si PUBLIC_RNC (API) / VITE_PUBLIC_RNC (web) tiene valor. Sin valor
 * la línea del RNC se omite por completo. No configurarlo hasta que la DGII confirme la
 * inscripción como contribuyente (al 31-oct-2026 la cédula no figura inscrita).
 */
import { LEGAL_OPERATOR_ADDRESS, LEGAL_OPERATOR_NAME } from "./legal";

/** Business identity shown on legal pages and receipts. */
export type BusinessInfo = {
  name: string;
  /** Vacío = no se muestra. */
  rnc: string;
  address: string;
  phone: string;
  email: string;
  privacyEmail: string;
};

/** Business identity (legal owner "Rafael Mateo, persona física"). */
export function businessInfo(publicRnc?: string | null): BusinessInfo {
  return {
    name: LEGAL_OPERATOR_NAME,
    rnc: (publicRnc ?? "").trim(),
    address: LEGAL_OPERATOR_ADDRESS,
    phone: "849-581-8823",
    email: "contacto@doctoresrd.com",
    privacyEmail: "privacidad@doctoresrd.com",
  };
}

/** Línea del comercio: "Rafael Mateo, persona física, RNC …, dirección. Teléfono …". */
export function businessLine(b: BusinessInfo): string {
  return [b.name, b.rnc ? `RNC ${b.rnc}` : "", b.address].filter(Boolean).join(", ") + `. Teléfono ${b.phone}.`;
}

/**
 * Rellena {{RNC}}, {{DIRECCION}}, {{TELEFONO}} de los textos de Compliance.
 * Sin RNC se elimina el fragmento ", RNC {{RNC}}" completo (nunca queda vacío).
 * La dirección configurada ya termina en "República Dominicana": no se repite.
 */
export function fillBusinessTokens(md: string, b: BusinessInfo): string {
  md = publicIdentity(md);
  let out = b.rnc ? md.split("{{RNC}}").join(b.rnc) : md.replace(/^RNC: \{\{RNC\}\}[ \t]*\r?\n/gm, "").replace(/,?\s*RNC:? \{\{RNC\}\}/g, "");
  const country = ", República Dominicana";
  const addr = b.address.endsWith("República Dominicana") ? b.address.slice(0, -country.length) : b.address;
  out = out.split("{{DIRECCION}}").join(addr).split("{{TELEFONO}}").join(b.phone);
  return out;
}

/* ------------------------------------------------------------------ Precios */

export const ITBIS_RATE = 0.18;
/** Doctor plan, US$ per month. */
export const PRICE_DOCTOR_USD = 45;
/** Extra auxiliar seat, US$ per month. */
export const PRICE_AUXILIAR_USD = 10;
/** Anual = 12 meses con 10% de descuento sobre todo (Cláusulas v1.2): médico US$486/año, auxiliar US$108/año, + ITBIS. Fijo, no configurable. */
export const ANNUAL_MONTHS_DEFAULT = 12;
/** Annual plan discount. */
export const ANNUAL_DISCOUNT = 0.1;
/** Precio anual en US$ de un concepto mensual: 12 × mensual − 10%. */
export const annualUsd = (monthlyUsd: number) => Math.round(monthlyUsd * ANNUAL_MONTHS_DEFAULT * (1 - ANNUAL_DISCOUNT) * 100) / 100;
/** Doctor plan, US$ per year. */
export const PRICE_DOCTOR_ANNUAL_USD = annualUsd(PRICE_DOCTOR_USD);
/** Auxiliar seat, US$ per year. */
export const PRICE_AUXILIAR_ANNUAL_USD = annualUsd(PRICE_AUXILIAR_USD);
/** Tasa de venta de referencia del BCRD publicada el 30-oct-2026 (bancentral.gov.do). Configurable. */
export const USD_DOP_RATE_DEFAULT = 60.5689;
/** Date of the default USD/DOP rate. */
export const USD_DOP_RATE_DATE_DEFAULT = "2026-10-30";

/** Who pays. */
export type BillingOwnerType = "doctor" | "institution";
/** Billing interval. */
export type BillingInterval = "monthly" | "annual";

/** Exchange rate and annual months. */
export type PricingConfig = { rate: number; rateDate: string; annualMonths: number };

/** Price quote. */
export type Quote = {
  ownerType: BillingOwnerType;
  interval: BillingInterval;
  auxiliares: number;
  months: number;
  /** Líneas en US$ (referencia) y RD$ centavos (lo cobrado). */
  planUsd: number;
  auxUsd: number;
  subtotalUsd: number;
  planCents: number;
  auxCents: number;
  subtotalCents: number;
  itbisCents: number;
  totalCents: number;
  rate: number;
  rateDate: string;
};

/** DOP to cents. */
const cents = (dop: number) => Math.round(dop * 100);

/** doctor: 45 + n×10 (anual: 486 + n×108); institución: n×10 (anual n×108) (n=0 → total 0, sin cobro). ITBIS 18% aparte. */
export function quote(ownerType: BillingOwnerType, auxiliares: number, interval: BillingInterval, cfg: PricingConfig): Quote {
  const n = Math.max(0, Math.floor(auxiliares));
  const months = interval === "annual" ? ANNUAL_MONTHS_DEFAULT : 1;
  const per = (m: number) => (interval === "annual" ? annualUsd(m) : m);
  const planUsd = ownerType === "doctor" ? per(PRICE_DOCTOR_USD) : 0;
  const auxUsd = per(PRICE_AUXILIAR_USD) * n;
  const planCents = cents(planUsd * cfg.rate);
  const auxCents = cents(auxUsd * cfg.rate);
  const subtotalCents = planCents + auxCents;
  const itbisCents = Math.round(subtotalCents * ITBIS_RATE);
  return {
    ownerType, interval, auxiliares: n, months, planUsd, auxUsd, subtotalUsd: planUsd + auxUsd,
    planCents, auxCents, subtotalCents, itbisCents, totalCents: subtotalCents + itbisCents, rate: cfg.rate, rateDate: cfg.rateDate,
  };
}

/* ------------------------------------------------------- Precios HandyPay (US$, ITBIS incluido) */

/**
 * HandyPay (BILLING_MODE=handypay, ruta de cobro vigente): precios FIJOS en US$ con ITBIS 18% INCLUIDO.
 * Sin tasa de cambio ni cobros por uso. Cada valor es una sola constante: cambiar un precio es una línea.
 * Médico: US$60.00/mes (US$50.85 + ITBIS US$9.15) y US$648.00/año (US$549.15 + ITBIS US$98.85; 12×US$60 −10%).
 * Auxiliar (cantidad = asientos de la suscripción): US$11.80/mes (US$10 + ITBIS) y US$127.44/año (US$108 + ITBIS).
 * HP_ANNUAL_ENABLED=false oculta y bloquea el plan anual en la ruta HandyPay.
 */
export const HP_CURRENCY = "usd";
/** HandyPay doctor plan, monthly (cents). */
export const HP_DOCTOR_MONTHLY_CENTS = 6000;
/** HandyPay doctor plan, annual (cents). */
export const HP_DOCTOR_ANNUAL_CENTS = 64800;
/** HandyPay auxiliar seat, monthly (cents). */
export const HP_AUXILIAR_MONTHLY_CENTS = 1180;
/** HandyPay auxiliar seat, annual (cents). */
export const HP_AUXILIAR_ANNUAL_CENTS = 12744;
/** Whether annual billing is offered. */
export const HP_ANNUAL_ENABLED = true;

/**
 * Desglose EXACTO (neto + ITBIS 18%) de cada precio HandyPay, tal como se muestra en /precios, Mi plan y el resumen
 * previo al pago: 60.00 = 50.85 + 9.15; 648.00 = 549.15 + 98.85; 11.80 = 10.00 + 1.80; 127.44 = 108.00 + 19.44.
 */
export const HP_ITBIS_SPLITS: Readonly<Record<number, { netCents: number; itbisCents: number }>> = Object.freeze({
  [HP_DOCTOR_MONTHLY_CENTS]: { netCents: 5085, itbisCents: 915 },
  [HP_DOCTOR_ANNUAL_CENTS]: { netCents: 54915, itbisCents: 9885 },
  [HP_AUXILIAR_MONTHLY_CENTS]: { netCents: 1000, itbisCents: 180 },
  [HP_AUXILIAR_ANNUAL_CENTS]: { netCents: 10800, itbisCents: 1944 },
});

/** Precio unitario con ITBIS incluido (centavos US$), o null si ese intervalo no se vende. */
export function hpUnitCents(line: "plan" | "seats", interval: BillingInterval): number | null {
  if (interval === "annual" && !HP_ANNUAL_ENABLED) return null;
  if (line === "plan") return interval === "annual" ? HP_DOCTOR_ANNUAL_CENTS : HP_DOCTOR_MONTHLY_CENTS;
  return interval === "annual" ? HP_AUXILIAR_ANNUAL_CENTS : HP_AUXILIAR_MONTHLY_CENTS;
}

/** Desglosa un total con ITBIS incluido: neto = round(total / 1.18), ITBIS = total − neto. */
export function splitItbisIncluded(totalCents: number): { netCents: number; itbisCents: number } {
  const fixed = HP_ITBIS_SPLITS[totalCents];
  if (fixed) return { ...fixed };
  const netCents = Math.round(totalCents / (1 + ITBIS_RATE));
  return { netCents, itbisCents: totalCents - netCents };
}

/** One quote line (plan or seats). */
export type HpQuoteLine = { line: "plan" | "seats"; quantity: number; unitCents: number; totalCents: number; netCents: number; itbisCents: number };
/** HandyPay quote. */
export type HpQuote = { ownerType: BillingOwnerType; interval: BillingInterval; currency: "usd"; auxiliares: number; lines: HpQuoteLine[]; totalCents: number; netCents: number; itbisCents: number };

/** doctor: plan ×1 + auxiliares ×n; institución: auxiliares ×n (n=0 → sin cobro). null si el intervalo no se vende. */
export function hpQuote(ownerType: BillingOwnerType, auxiliares: number, interval: BillingInterval): HpQuote | null {
  const n = Math.max(0, Math.floor(auxiliares));
  const lines: HpQuoteLine[] = [];
  const add = (line: "plan" | "seats", quantity: number) => {
    const unit = hpUnitCents(line, interval);
    if (unit === null) return false;
    if (quantity > 0) {
      const total = unit * quantity;
      lines.push({ line, quantity, unitCents: unit, totalCents: total, ...splitItbisIncluded(total) });
    }
    return true;
  };
  if (ownerType === "doctor" && !add("plan", 1)) return null;
  if (!add("seats", n)) return null;
  const totalCents = lines.reduce((a, l) => a + l.totalCents, 0);
  const netCents = lines.reduce((a, l) => a + l.netCents, 0);
  return { ownerType, interval, currency: "usd", auxiliares: n, lines, totalCents, netCents, itbisCents: totalCents - netCents };
}

/**
 * Equivalente de REFERENCIA en RD$ de un precio en US$ (Ley 358-05 art. 87; Decreto 236-08 art. 38).
 * El cobro HandyPay es en US$; esto solo informa. Usa la tasa BCRD fijada por el admin (o por env) y su fecha.
 * Sin tasa fijada (solo el valor por defecto del código) no se muestra: nunca se inventa una tasa.
 */
export type BcrdRateRef = { rate: number; rateDate: string };
/** Where the exchange rate came from. */
export type RateSource = "admin" | "env" | "default";

/** Toma la tasa de GET /billing/pricing solo si la API dice que está fijada (rateSet). API vieja sin el campo → null. */
export function rateRefFromPricing(r: unknown): BcrdRateRef | null {
  if (!r || typeof r !== "object") return null;
  const o = r as { rate?: unknown; rateDate?: unknown; rateSet?: unknown };
  const rate = Number(o.rate);
  const rateDate = typeof o.rateDate === "string" ? o.rateDate : "";
  if (o.rateSet !== true || !Number.isFinite(rate) || rate <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(rateDate)) return null;
  return { rate, rateDate };
}

/** RD$ enteros (redondeo al peso) de un monto en centavos de US$. */
export function dopReferencePesos(usdCents: number, ref: BcrdRateRef): number {
  return Math.round((usdCents / 100) * ref.rate);
}

/** "2026-11-10" → "10/11/2026" (dd/mm/aaaa, como se usa en RD). */
export function formatDateDdMmYyyy(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-11-10" → "Nov 10, 2026" (sin ambigüedad día/mes para lectores en inglés). */
export function formatDateEn(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const mi = m ? Number(m[2]) - 1 : -1;
  return m && mi >= 0 && mi < 12 ? `${EN_MONTHS[mi]} ${Number(m[3])}, ${m[1]}` : iso;
}

/** "≈ RD$3,634 (tasa BCRD del 30/10/2026)" / "≈ RD$3,634 (BCRD rate of Oct 30, 2026)". */
export function formatDopReference(usdCents: number, ref: BcrdRateRef, lang: "es" | "en" = "es"): string {
  const pesos = dopReferencePesos(usdCents, ref).toLocaleString("en-US");
  return lang === "en" ? `≈ RD$${pesos} (BCRD rate of ${formatDateEn(ref.rateDate)})` : `≈ RD$${pesos} (tasa BCRD del ${formatDateDdMmYyyy(ref.rateDate)})`;
}

/** Cents to US$ text. */
export function formatUsdCents(c: number): string {
  return "US$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Cents to RD$ text. */
export function formatDop(centsValue: number): string {
  return "RD$" + (centsValue / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** US$ text. */
export function formatUsd(v: number): string {
  return "US$" + v.toLocaleString("en-US", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
}

/** Versión del anexo de pagos (Cláusulas de Precios y Renovación + políticas de pago). Se acepta en el checkout. */
export const PAYMENT_TERMS_VERSION = "1.3";

/**
 * Sustituye en los textos legales existentes "RNC y domicilio disponibles a solicitud"
 * y "RNC disponible a solicitud" por los datos visibles del comercio.
 */
export function withBusinessIdentity(md: string, b: BusinessInfo): string {
  const addr = `domicilio en ${b.address}`;
  return publicIdentity(md)
    .replace(/RNC y domicilio disponibles a solicitud/g, b.rnc ? `RNC ${b.rnc}, ${addr}` : addr)
    .replace(/con RNC disponible a solicitud/g, b.rnc ? `con RNC ${b.rnc}, ${addr}` : `con ${addr}`)
    .replace(/RNC disponible a solicitud/g, b.rnc ? `RNC ${b.rnc}, ${addr}` : addr);
}

/** Enlace que sustituye nombre, domicilio y teléfono del titular fuera de /contacto. */
export const CONTACT_LINK_MD = "[Ver datos de contacto](/contacto)";
/**
 * Solo /contacto muestra nombre, domicilio y teléfono del titular. Para el resto de páginas
 * se sustituyen por un enlace a /contacto al mostrar el texto (el texto aceptado y su hash no cambian).
 */
export function publicIdentity(md: string): string {
  const L = CONTACT_LINK_MD;
  return md
    .replace(/Rafael Mateo, persona física\. Domicilio: \{\{DIRECCION\}\}, República Dominicana\. Teléfono: \{\{TELEFONO\}\}\./g, `DoctoresRD.com (${L}).`)
    .replace(/Rafael Mateo, persona física,? (?:con )?RNC (?:y domicilio disponibles|disponible) a solicitud,?/g, (m) => `DoctoresRD.com (${L})${m.endsWith(",") ? "," : ""}`)
    .replace(/Rafael Mateo, persona física \(DoctoresRD\)/g, `DoctoresRD (${L})`)
    .replace(/Rafael Mateo, persona física,?/g, (m) => `DoctoresRD.com (${L})${m.endsWith(",") ? "," : ""}`)
    .replace(/ o llame al \{\{TELEFONO\}\}/g, ` (${L})`)
    .replace(/\{\{TELEFONO\}\}/g, L)
    .replace(/\{\{DIRECCION\}\}(, República Dominicana)?/g, L);
}
