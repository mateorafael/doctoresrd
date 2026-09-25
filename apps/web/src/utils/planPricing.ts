/**
 * Web mirror of the @doctoresrd/shared plan prices (item 20; keep in sync).
 * ONE DoctoresRD plan: RD$500/month or RD$5,400/year (10% off RD$6,000), includes the
 * exequátur verification. Boost: RD$500 one-time for 3 days (72h).
 */
export type PlanInterval = "monthly" | "yearly";

export const PLAN_MONTHLY_AMOUNT_DOP = 500;
export const PLAN_YEARLY_DISCOUNT_PERCENT = 10;
export const PLAN_YEARLY_FULL_PRICE_DOP = PLAN_MONTHLY_AMOUNT_DOP * 12;
export const PLAN_YEARLY_AMOUNT_DOP =
  (PLAN_YEARLY_FULL_PRICE_DOP * (100 - PLAN_YEARLY_DISCOUNT_PERCENT)) / 100;

export const PLAN_AMOUNT_DOP: Record<PlanInterval, number> = {
  monthly: PLAN_MONTHLY_AMOUNT_DOP,
  yearly: PLAN_YEARLY_AMOUNT_DOP,
};

export const BOOST_AMOUNT_DOP = 500;
export const BOOST_DURATION_HOURS = 72;

/** "RD$5,400" (comma thousands, as used across the site). */
export function formatDop(amount: number): string {
  return `RD$${amount.toLocaleString("en-US")}`;
}
