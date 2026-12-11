/**
 * Pricing page.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { request } from "../api/client";
import { PaymentBrands } from "../components/PaymentBrands";
import { PAYMENT_POLICY_LINKS } from "../legal/pagos";
import { useSeo } from "../seo/useSeo";
import { pricingMeta } from "../seo/content";
import { FREE_MODE } from "../utils/freeMode";
import {
  HP_ANNUAL_ENABLED,
  HP_AUXILIAR_ANNUAL_CENTS,
  HP_AUXILIAR_MONTHLY_CENTS,
  HP_DOCTOR_ANNUAL_CENTS,
  HP_DOCTOR_MONTHLY_CENTS,
  formatUsdCents,
  splitItbisIncluded,
  ITBIS_RATE,
  PRICE_AUXILIAR_USD,
  PRICE_DOCTOR_USD,
  PRICING_FALLBACK,
  formatDop,
  formatUsd,
  annualUsd,
  rateRefFromPricing,
  type BcrdRateRef,
  type PricingConfig,
} from "../utils/business";
import { DopRef, DopRefNote } from "../facturacion/DopReference";

type PricingResponse = PricingConfig & { freeMode?: boolean; displayProvider?: string };
type Provider = "handypay" | "azul";

/** Date in Spanish. */
function fmtDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("es-DO", { day: "numeric", month: "long", year: "numeric" });
}

/** One price row (US$ and DOP reference). */
function PriceRow({ label, usd, cfg, months }: { label: string; usd: number; cfg: PricingConfig; months: number }) {
  const usdTotal = months === 1 ? usd : annualUsd(usd);
  const perUnit = Math.round(usdTotal * cfg.rate * 100);
  const itbis = Math.round(perUnit * ITBIS_RATE);
  return (
    <tr>
      <td>{label}</td>
      <td><strong>{formatDop(perUnit)}</strong> <small>(equivalente a {formatUsd(usdTotal)})</small></td>
      <td>{formatDop(itbis)}</td>
      <td><strong>{formatDop(perUnit + itbis)}</strong></td>
    </tr>
  );
}

/** HandyPay: precio fijo en US$ con ITBIS incluido (desglosado). */
function UsdRow({ label, cents, rate }: { label: string; cents: number; rate: BcrdRateRef | null }) {
  const s = splitItbisIncluded(cents);
  return (
    <tr>
      <td>{label}</td>
      <td>{formatUsdCents(s.netCents)}<DopRef cents={s.netCents} rate={rate} /></td>
      <td>{formatUsdCents(s.itbisCents)}<DopRef cents={s.itbisCents} rate={rate} /></td>
      <td><strong>{formatUsdCents(cents)}</strong><DopRef cents={cents} rate={rate} /></td>
    </tr>
  );
}

/** HandyPay prices. */
function HandypayPrices({ rate }: { rate: BcrdRateRef | null }) {
  const usd = (c: number) => <>{formatUsdCents(c)}<DopRef cents={c} rate={rate} /></>;
  const head = <thead><tr><th>Concepto</th><th>Precio sin ITBIS</th><th>ITBIS (18%)</th><th>Total (ITBIS incluido)</th></tr></thead>;
  return (
    <>
      <h2>Plan mensual</h2>
      <table className="pricing-table">
        {head}
        <tbody>
          <UsdRow label="Plan Médico" cents={HP_DOCTOR_MONTHLY_CENTS} rate={rate} />
          <UsdRow label="Cada Profesional Auxiliar" cents={HP_AUXILIAR_MONTHLY_CENTS} rate={rate} />
        </tbody>
      </table>
      {HP_ANNUAL_ENABLED ? (
        <>
          <h2>Plan anual (12 meses con 10% de descuento)</h2>
          <table className="pricing-table">
            {head}
            <tbody>
              <UsdRow label="Plan Médico" cents={HP_DOCTOR_ANNUAL_CENTS} rate={rate} />
              <UsdRow label="Cada Profesional Auxiliar" cents={HP_AUXILIAR_ANNUAL_CENTS} rate={rate} />
            </tbody>
          </table>
        </>
      ) : null}
      <DopRefNote rate={rate} />
      <h2>Cómo se calcula</h2>
      <ul>
        <li>Médico: {usd(HP_DOCTOR_MONTHLY_CENTS)} al mes + {usd(HP_AUXILIAR_MONTHLY_CENTS)} al mes por cada Profesional Auxiliar activo que haya creado.</li>
        {HP_ANNUAL_ENABLED ? <li>Plan anual: 12 meses con 10% de descuento — {usd(HP_DOCTOR_ANNUAL_CENTS)} al año por médico y {usd(HP_AUXILIAR_ANNUAL_CENTS)} al año por cada Profesional Auxiliar.</li> : null}
        <li>Clínicas y hospitales: la cuenta es gratis; solo pagan {usd(HP_AUXILIAR_MONTHLY_CENTS)} al mes por cada Profesional Auxiliar activo. Sin auxiliares, no hay cobro.</li>
        <li>Farmacias y laboratorios: gratis.</li>
        <li>Precios fijos en dólares (US$), con el <strong>ITBIS (18%) incluido</strong> y desglosado. Su banco puede aplicar cargos propios por la conversión.</li>
        <li>Los cambios en el número de auxiliares se cobran a partir de la siguiente renovación; no hay cargos por uso.</li>
        <li>Renovación automática hasta que cancele; puede cancelar en cualquier momento y conserva el acceso hasta el final del periodo pagado.</li>
      </ul>
    </>
  );
}

/** Pricing page. */
export function PricingPage(props: { provider?: Provider; rateRef?: BcrdRateRef | null }) {
  const forced = props.provider;
  const [rate, setRate] = useState<BcrdRateRef | null>(props.rateRef ?? null);
  useSeo(pricingMeta());
  const [cfg, setCfg] = useState<PricingConfig>(PRICING_FALLBACK);
  const [free, setFree] = useState<boolean>(FREE_MODE);
  const [prov, setProv] = useState<Provider>(forced ?? "handypay");
  useEffect(() => {
    let alive = true;
    request<PricingResponse>("/billing/pricing")
      .then((r) => {
        if (!alive || !(r?.rate > 0)) return;
        setRate(rateRefFromPricing(r));
        setCfg({ rate: r.rate, rateDate: r.rateDate, annualMonths: PRICING_FALLBACK.annualMonths });
        if (typeof r.freeMode === "boolean") setFree(r.freeMode);
        if (!forced) setProv(r.displayProvider === "azul" ? "azul" : "handypay");
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [forced]);
  return (
    <article className="card legal-page pricing-page" data-testid="pricing-page">
      <h1>Precios</h1>
      {free ? (
        <p className="pricing-page__free" data-testid="pricing-free-note">
          <strong>Gratis hasta previo aviso.</strong> Hoy no se cobra nada; estos son los precios que aplicarán cuando
          activemos los pagos, con al menos 30 días de aviso por correo.
        </p>
      ) : null}
      <p>
        Las cuentas de <strong>pacientes, farmacias, laboratorios, clínicas y hospitales son gratis</strong>. Los médicos
        pagan su plan, y cada Profesional Auxiliar lo paga el médico o la clínica u hospital que lo creó (el auxiliar nunca paga).
      </p>

      {prov === "azul" ? (
        <>
      <h2>Plan mensual</h2>
      <table className="pricing-table">
        <thead>
          <tr><th>Concepto</th><th>Precio</th><th>ITBIS (18%)</th><th>Total</th></tr>
        </thead>
        <tbody>
          <PriceRow label="Plan Médico" usd={PRICE_DOCTOR_USD} cfg={cfg} months={1} />
          <PriceRow label="Cada Profesional Auxiliar" usd={PRICE_AUXILIAR_USD} cfg={cfg} months={1} />
        </tbody>
      </table>

      <h2>Plan anual (12 meses con 10% de descuento)</h2>
      <table className="pricing-table">
        <thead>
          <tr><th>Concepto</th><th>Precio</th><th>ITBIS (18%)</th><th>Total</th></tr>
        </thead>
        <tbody>
          <PriceRow label="Plan Médico" usd={PRICE_DOCTOR_USD} cfg={cfg} months={12} />
          <PriceRow label="Cada Profesional Auxiliar" usd={PRICE_AUXILIAR_USD} cfg={cfg} months={12} />
        </tbody>
      </table>

      <h2>Cómo se calcula</h2>
      <ul>
        <li>Médico: US$45 al mes + US$10 al mes por cada Profesional Auxiliar activo que haya creado.</li>
        <li>Plan anual: 12 meses con 10% de descuento sobre todo — US$486 al año por médico y US$108 al año por cada Profesional Auxiliar, más ITBIS.</li>
        <li>Clínicas y hospitales: la cuenta es gratis; solo pagan US$10 al mes por cada Profesional Auxiliar activo. Sin auxiliares, no hay cobro.</li>
        <li>Farmacias y laboratorios: gratis.</li>
        <li>
          El cobro se hace en pesos dominicanos (RD$). El equivalente en US$ es una referencia, calculado con la tasa de{" "}
          <strong>RD${cfg.rate.toFixed(4)} por US$1</strong> del Banco Central de la República Dominicana del {fmtDate(cfg.rateDate)}.
          Antes de pagar verá el monto exacto en RD$.
        </li>
        <li>El ITBIS (18%) se muestra por separado y se incluye en el total cobrado.</li>
        <li>Renovación automática hasta que cancele; puede cancelar en cualquier momento y conserva el acceso hasta el final del periodo pagado.</li>
      </ul>

        </>
      ) : (
        <HandypayPrices rate={rate} />
      )}

      <p><PaymentBrands provider={prov} /></p>
      <p>
        Políticas:{" "}
        {PAYMENT_POLICY_LINKS.map((l, i) => (
          <span key={l.path}>
            {i ? " · " : ""}
            <Link to={l.path}>{l.label}</Link>
          </span>
        ))}
        {" · "}
        <Link to="/contacto">Contacto</Link>
      </p>
    </article>
  );
}
