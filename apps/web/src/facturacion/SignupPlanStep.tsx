/** Paso de plan al crear cuenta de médico: Mensual / Anual. HandyPay (vigente): US$ fijos con ITBIS incluido. AZUL (latente): RD$ con tasa e ITBIS aparte. */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { request } from "../api/client";
import { FREE_MODE } from "../utils/freeMode";
import {
  HP_ANNUAL_ENABLED,
  HP_AUXILIAR_ANNUAL_CENTS,
  HP_AUXILIAR_MONTHLY_CENTS,
  HP_DOCTOR_ANNUAL_CENTS,
  HP_DOCTOR_MONTHLY_CENTS,
  formatUsdCents,
  PRICE_AUXILIAR_ANNUAL_USD,
  PRICE_AUXILIAR_USD,
  PRICING_FALLBACK,
  formatDop,
  formatUsd,
  quote,
  rateRefFromPricing,
  type BcrdRateRef,
  type BillingInterval,
  type PricingConfig,
} from "../utils/business";
import { DopRef, DopRefNote, ItbisBreakdown } from "./DopReference";

/** rateRef: tasa BCRD fijada por el admin para el equivalente de referencia en RD$ (null = se oculta). */
export type SignupPricing = { cfg: PricingConfig; freeMode: boolean; billingMode: string | null; displayProvider?: "handypay" | "azul"; rateRef?: BcrdRateRef | null };
/** Pricing used if the API can't be reached. */
export const SIGNUP_PRICING_FALLBACK: SignupPricing = { cfg: PRICING_FALLBACK, freeMode: FREE_MODE, billingMode: null, displayProvider: "handypay", rateRef: null };
/** Note shown while FREE_MODE is on. */
export const FREE_SIGNUP_NOTE = "Gratis por ahora — te avisaremos antes de cualquier cobro";

/** GET /billing/pricing (público): tasa vigente, FREE_MODE y BILLING_MODE. */
export function useSignupPricing(): SignupPricing {
  const [p, setP] = useState<SignupPricing>(SIGNUP_PRICING_FALLBACK);
  useEffect(() => {
    let alive = true;
    request<PricingConfig & { freeMode?: boolean; billingMode?: string | null; displayProvider?: string }>("/billing/pricing")
      .then((r) => {
        if (!alive || !(r?.rate > 0)) return;
        setP({
          cfg: { rate: r.rate, rateDate: r.rateDate, annualMonths: PRICING_FALLBACK.annualMonths },
          freeMode: typeof r.freeMode === "boolean" ? r.freeMode : FREE_MODE,
          billingMode: r.billingMode ?? null,
          displayProvider: r.displayProvider === "azul" ? "azul" : "handypay",
          rateRef: rateRefFromPricing(r),
        });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return p;
}

/** Date in Spanish. */
function fmtDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("es-DO", { day: "numeric", month: "long", year: "numeric" });
}

/** Ruta HandyPay: precio fijo en US$ con ITBIS incluido. */
function HandypayPlanStep({ value, onChange, freeMode, rate }: { value: BillingInterval; onChange: (v: BillingInterval) => void; freeMode: boolean; rate: BcrdRateRef | null }) {
  const opts: [BillingInterval, string, number, string][] = [
    ["monthly", "Mensual", HP_DOCTOR_MONTHLY_CENTS, "al mes"],
    ...(HP_ANNUAL_ENABLED ? [["annual", "Anual", HP_DOCTOR_ANNUAL_CENTS, "al año (12 meses con 10% de descuento)"] as [BillingInterval, string, number, string]] : []),
  ];
  return (
    <fieldset className="signup-plan" data-testid="signup-plan">
      <legend>Elige tu plan</legend>
      {opts.map(([k, label, cents, per]) => (
        <label key={k} className={`plan-option${value === k ? " is-selected" : ""}`}>
          <input type="radio" name="signup-plan" value={k} checked={value === k} onChange={() => onChange(k)} />{" "}
          <strong>{label}</strong> — {formatUsdCents(cents)}<DopRef cents={cents} rate={rate} /> {per}
          <br />
          <ItbisBreakdown totalCents={cents} rate={rate} testId={`signup-itbis-${k}`} />
        </label>
      ))}
      <p className="muted small">Precios en dólares (US$), con ITBIS incluido.</p>
      <DopRefNote rate={rate} />
      <p className="muted small">
        Cada Profesional Auxiliar cuesta {formatUsdCents(HP_AUXILIAR_MONTHLY_CENTS)}<DopRef cents={HP_AUXILIAR_MONTHLY_CENTS} rate={rate} /> al mes
        {HP_ANNUAL_ENABLED ? <> o {formatUsdCents(HP_AUXILIAR_ANNUAL_CENTS)}<DopRef cents={HP_AUXILIAR_ANNUAL_CENTS} rate={rate} /> al año</> : null} (ITBIS incluido) y lo paga el médico. <Link to="/precios" target="_blank">Ver precios</Link>
      </p>
      {freeMode ? (
        <p className="pricing-page__free" data-testid="signup-plan-free">
          <strong>{FREE_SIGNUP_NOTE}</strong>
        </p>
      ) : null}
    </fieldset>
  );
}

/** Plan step in doctor signup. */
export function SignupPlanStep({ value, onChange, pricing }: { value: BillingInterval; onChange: (v: BillingInterval) => void; pricing: SignupPricing }) {
  const { cfg, freeMode } = pricing;
  if (pricing.displayProvider !== "azul") return <HandypayPlanStep value={value} onChange={onChange} freeMode={freeMode} rate={pricing.rateRef ?? null} />;
  const opts: [BillingInterval, string, string][] = [
    ["monthly", "Mensual", "al mes"],
    ["annual", "Anual", "al año (12 meses con 10% de descuento)"],
  ];
  return (
    <fieldset className="signup-plan" data-testid="signup-plan">
      <legend>Elige tu plan</legend>
      {opts.map(([k, label, per]) => {
        const q = quote("doctor", 0, k, cfg);
        return (
          <label key={k} className={`plan-option${value === k ? " is-selected" : ""}`}>
            <input type="radio" name="signup-plan" value={k} checked={value === k} onChange={() => onChange(k)} />{" "}
            <strong>{label}</strong> — {formatUsd(q.planUsd)} {per}
            <br />
            <span className="small">
              {formatDop(q.subtotalCents)} + ITBIS (18%) {formatDop(q.itbisCents)} = <strong>{formatDop(q.totalCents)}</strong>
            </span>
          </label>
        );
      })}
      <p className="muted small">
        Montos en RD$ con la tasa del Banco Central de RD$ {cfg.rate.toFixed(4)} por US$1 del {fmtDate(cfg.rateDate)}. El ITBIS se muestra aparte.
      </p>
      <p className="muted small">
        Cada Profesional Auxiliar cuesta {formatUsd(PRICE_AUXILIAR_USD)} al mes o {formatUsd(PRICE_AUXILIAR_ANNUAL_USD)} al año (+ITBIS) y lo paga el médico. <Link to="/precios" target="_blank">Ver precios</Link>
      </p>
      {freeMode ? (
        <p className="pricing-page__free" data-testid="signup-plan-free">
          <strong>{FREE_SIGNUP_NOTE}</strong>
        </p>
      ) : null}
    </fieldset>
  );
}
