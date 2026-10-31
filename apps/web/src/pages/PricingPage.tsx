import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { request } from "../api/client";
import { PaymentBrands } from "../components/PaymentBrands";
import { PAYMENT_POLICY_LINKS } from "../legal/pagos";
import { useSeo } from "../seo/useSeo";
import { pricingMeta } from "../seo/content";
import { FREE_MODE } from "../utils/freeMode";
import {
  ITBIS_RATE,
  PRICE_AUXILIAR_USD,
  PRICE_DOCTOR_USD,
  PRICING_FALLBACK,
  formatDop,
  formatUsd,
  annualUsd,
  type PricingConfig,
} from "../utils/business";

type PricingResponse = PricingConfig & { freeMode?: boolean };

function fmtDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("es-DO", { day: "numeric", month: "long", year: "numeric" });
}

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

export function PricingPage() {
  useSeo(pricingMeta());
  const [cfg, setCfg] = useState<PricingConfig>(PRICING_FALLBACK);
  const [free, setFree] = useState<boolean>(FREE_MODE);
  useEffect(() => {
    let alive = true;
    request<PricingResponse>("/billing/pricing")
      .then((r) => {
        if (!alive || !(r?.rate > 0)) return;
        setCfg({ rate: r.rate, rateDate: r.rateDate, annualMonths: PRICING_FALLBACK.annualMonths });
        if (typeof r.freeMode === "boolean") setFree(r.freeMode);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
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

      <p><PaymentBrands /></p>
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
