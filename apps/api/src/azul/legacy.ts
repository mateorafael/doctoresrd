/** AZUL → existing doctor plan vocabulary. No new entitlement authority. */
import { PLAN_PAYMENT_GRACE_DAYS } from "@doctoresrd/shared";
import { getDoctor } from "../data/fake";
import { setSubscriptionRecord } from "../data/billingStore";
import { setPaymentGraceUntil } from "../data/planGrace";
import { clearSuspensionCache } from "./statusCache";
import type { Sub } from "./store";

/** Maps an AZUL subscription to the legacy plan fields on the doctor profile. */
export function legacyPlan(s: Sub) {
  const subscriptionStatus: "active" | "past_due" | "canceled" | "none" = s.status === "active" ? "active" : s.status === "past_due" || s.status === "suspended" ? "past_due" : s.status === "canceled" ? "canceled" : "none";
  const paymentGraceUntil = s.status === "past_due"
    ? new Date(+(s.pastDueSince ?? s.currentPeriodEnd ?? new Date(0)) + PLAN_PAYMENT_GRACE_DAYS * 86_400_000)
    : s.status === "suspended" ? new Date(0) : null;
  return {
    subscriptionStatus, paymentGraceUntil, hasSubscriptionRecord: true,
    planInterval: s.interval === "annual" ? "yearly" : "monthly",
    subscriptionRenewsAt: s.status === "active" || s.status === "past_due" ? s.currentPeriodEnd : null,
    subscriptionCancelAtPeriodEnd: s.status === "active" && s.cancelAtPeriodEnd,
    paymentFailedAt: s.pastDueSince,
  };
}
/** Keeps the legacy cached plan/status fields in sync with the subscription. */
export function syncLegacyCache(s: Sub): void {
  if (s.ownerType !== "doctor") return;
  clearSuspensionCache(s.ownerId);
  const d = getDoctor(s.ownerId);
  if (!d) return;
  const p = legacyPlan(s);
  d.subscriptionStatus = p.subscriptionStatus;
  // Paying must not undo an administrator's deactivation or hidden flag.
  setPaymentGraceUntil(s.ownerId, p.paymentGraceUntil?.toISOString() ?? null);
  setSubscriptionRecord(s.ownerId, {
    plan: p.planInterval as "monthly" | "yearly", renewsAt: p.subscriptionRenewsAt?.toISOString() ?? null,
    cancelAtPeriodEnd: p.subscriptionCancelAtPeriodEnd, paymentFailedAt: p.paymentFailedAt?.toISOString() ?? null,
    ...(p.subscriptionCancelAtPeriodEnd ? {} : { cancelRequestedAt: null }),
  });
}
