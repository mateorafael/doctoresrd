/**
 * DoctoresRD plan prices for the web app (item 20).
 * ONE DoctoresRD plan: RD$500/month or RD$5,400/year (10% off RD$6,000), includes the
 * exequátur verification. Boost: RD$500 one-time for 3 days (72h).
 *
 * The prices come from packages/shared (single source of truth, shared with the API);
 * this file used to keep its own copy.
 */
export { PLAN_AMOUNT_DOP, type PlanInterval } from "../../../../packages/shared/src/index";

/** "RD$5,400" (comma thousands, as used across the site). */
export function formatDop(amount: number): string {
  return `RD$${amount.toLocaleString("en-US")}`;
}
