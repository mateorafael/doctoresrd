/**
 * Equivalente de REFERENCIA en RD$ junto a cada precio en US$ (Ley 358-05 art. 87; Decreto 236-08 art. 38).
 * El cobro HandyPay es en US$. Solo se muestra si la API publica una tasa BCRD fijada por el admin (rateSet);
 * sin tasa fijada, o con una API anterior que no trae el campo, el equivalente se oculta (nunca se inventa).
 */
import { useEffect, useState } from "react";
import { request } from "../api/client";
import { useOptionalI18n } from "../i18n/context";
import { fillTemplate } from "../utils/bookingCancel";
import {
  formatDateDdMmYyyy,
  formatDateEn,
  formatDopReference,
  formatUsdCents,
  rateRefFromPricing,
  splitItbisIncluded,
  type BcrdRateRef,
} from "../utils/business";

let cached: Promise<BcrdRateRef | null> | null = null;

/** Tasa BCRD fijada (GET /billing/pricing), compartida entre componentes. null = no se muestra equivalente. */
export function fetchBcrdRate(): Promise<BcrdRateRef | null> {
  cached ??= request<unknown>("/billing/pricing").then(rateRefFromPricing).catch(() => {
    cached = null;
    return null;
  });
  return cached;
}

export function resetBcrdRateCacheForTests(): void {
  cached = null;
}

export function useBcrdRate(initial: BcrdRateRef | null = null): BcrdRateRef | null {
  const [ref, setRef] = useState<BcrdRateRef | null>(initial);
  useEffect(() => {
    let alive = true;
    void fetchBcrdRate().then((r) => { if (alive) setRef(r); });
    return () => { alive = false; };
  }, []);
  return ref;
}

/** "≈ RD$3,634 (tasa BCRD del 30/10/2026)" junto a un precio en US$, o nada si no hay tasa fijada. */
export function DopRef({ cents, rate }: { cents: number; rate: BcrdRateRef | null }) {
  const { lang, t } = useOptionalI18n();
  if (!rate || !(cents > 0)) return null;
  return (
    <span className="muted small dop-ref" data-testid="dop-ref" title={t("hpDopRefTitle")}>
      {" "}{formatDopReference(cents, rate, lang)}
    </span>
  );
}

/** Aclaración: el RD$ es referencia; el cobro es en US$. */
export function DopRefNote({ rate }: { rate: BcrdRateRef | null }) {
  const { lang, t } = useOptionalI18n();
  if (!rate) return null;
  const date = lang === "en" ? formatDateEn(rate.rateDate) : formatDateDdMmYyyy(rate.rateDate);
  return <p className="muted small" data-testid="dop-ref-note">{fillTemplate(t("hpDopRefNote"), { rate: rate.rate.toFixed(4), date })}</p>;
}

/** Desglose con ITBIS en línea aparte: sin ITBIS + ITBIS (18%) = total, cada uno con su equivalente RD$. */
export function ItbisBreakdown({ totalCents, split, rate, testId = "itbis-breakdown" }: {
  totalCents: number; split?: { netCents: number; itbisCents: number }; rate: BcrdRateRef | null; testId?: string;
}) {
  const { t } = useOptionalI18n();
  const s = split ?? splitItbisIncluded(totalCents);
  return (
    <span className="itbis-breakdown small" data-testid={testId}>
      <span>{t("hpNetPrice")}: {formatUsdCents(s.netCents)}<DopRef cents={s.netCents} rate={rate} /></span><br />
      <span>{t("hpItbis")}: {formatUsdCents(s.itbisCents)}<DopRef cents={s.itbisCents} rate={rate} /></span><br />
      <span><strong>{t("hpTotalItbisIncluded")}: {formatUsdCents(totalCents)}</strong><DopRef cents={totalCents} rate={rate} /></span>
    </span>
  );
}
