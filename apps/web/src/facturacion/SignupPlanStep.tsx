/** Paso de plan al crear cuenta de médico: Mensual / Anual con RD$, tasa con fecha e ITBIS aparte. */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { request } from "../api/client";
import { FREE_MODE } from "../utils/freeMode";
import {
  PRICE_AUXILIAR_ANNUAL_USD,
  PRICE_AUXILIAR_USD,
  PRICING_FALLBACK,
  formatDop,
  formatUsd,
  quote,
  type BillingInterval,
  type PricingConfig,
} from "../utils/business";

export type SignupPricing = { cfg: PricingConfig; freeMode: boolean; billingMode: string | null };
export const SIGNUP_PRICING_FALLBACK: SignupPricing = { cfg: PRICING_FALLBACK, freeMode: FREE_MODE, billingMode: null };
export const FREE_SIGNUP_NOTE = "Gratis por ahora — te avisaremos antes de cualquier cobro";

/** GET /billing/pricing (público): tasa vigente, FREE_MODE y BILLING_MODE. */
export function useSignupPricing(): SignupPricing {
  const [p, setP] = useState<SignupPricing>(SIGNUP_PRICING_FALLBACK);
  useEffect(() => {
    let alive = true;
    request<PricingConfig & { freeMode?: boolean; billingMode?: string | null }>("/billing/pricing")
      .then((r) => {
        if (!alive || !(r?.rate > 0)) return;
        setP({
          cfg: { rate: r.rate, rateDate: r.rateDate, annualMonths: PRICING_FALLBACK.annualMonths },
          freeMode: typeof r.freeMode === "boolean" ? r.freeMode : FREE_MODE,
          billingMode: r.billingMode ?? null,
        });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return p;
}

function fmtDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("es-DO", { day: "numeric", month: "long", year: "numeric" });
}

export function SignupPlanStep({ value, onChange, pricing }: { value: BillingInterval; onChange: (v: BillingInterval) => void; pricing: SignupPricing }) {
  const { cfg, freeMode } = pricing;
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
