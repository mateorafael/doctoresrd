/**
 * Doctor Area billing UI state (item 5: no paying twice).
 *
 * Mirrors the API guards in apps/api/src/services/billingGuards.ts:
 * - Plan (subscription): can pay unless subscriptionStatus === "active". A canceled
 *   subscription (item 6) stays active until the end of the paid period ("canceling"),
 *   so the subscribe button stays hidden until it lapses.
 * - Boost: needs an active plan; can pay unless a boost is active (not expired).
 * - Exequátur verification (included in the plan): only "none" / "rejected" / lapsed
 *   can be (re)submitted. "pending" is under review; "verified" is done.
 */
import type { DictKey, Lang } from "../i18n/dict";
import type { PlanInterval } from "./planPricing";
import { formatDrDate, formatDrDateTime } from "./drTime";


/** ISO to ms, or null. */
function parseTime(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : t;
}

/** Subscription state for the UI. */
export type SubscriptionUiState =
  | { kind: "active"; canPay: false; renewsAt: string | null }
  | { kind: "canceling"; canPay: false; endsAt: string | null }
  | { kind: "none" | "past_due" | "canceled"; canPay: true };

type SubscriptionCancelInfo = {
  cancelAtPeriodEnd?: boolean | null;
  endsAt?: string | null;
};

/** Subscription state from billing data. */
export function subscriptionUiState(
  status: string | null | undefined,
  renewsAt: string | null | undefined,
  now: Date = new Date(),
  cancel: SubscriptionCancelInfo = {}
): SubscriptionUiState {
  if (status === "active" && cancel.cancelAtPeriodEnd) {
    const t = parseTime(cancel.endsAt);
    // Past the paid period: it has lapsed (the API hides the profile on its next read).
    if (t !== null && t <= now.getTime()) return { kind: "canceled", canPay: true };
    return { kind: "canceling", canPay: false, endsAt: t !== null ? cancel.endsAt! : null };
  }
  if (status === "active") {
    const t = parseTime(renewsAt);
    // Only show a renewal date we actually know and that is still ahead.
    return {
      kind: "active",
      canPay: false,
      renewsAt: t !== null && t > now.getTime() ? renewsAt! : null,
    };
  }
  if (status === "past_due" || status === "canceled") return { kind: status, canPay: true };
  return { kind: "none", canPay: true };
}

/** Boost state for the UI. */
export type BoostUiState =
  | { kind: "active"; canPay: false; expiresAt: string | null }
  | { kind: "available"; canPay: true };

/** Same rule as the API's isBoostActive: no expiry means active until turned off. */
export function boostUiState(
  isBoosted: boolean | null | undefined,
  boostExpiresAt: string | null | undefined,
  now: Date = new Date()
): BoostUiState {
  if (!isBoosted) return { kind: "available", canPay: true };
  if (!boostExpiresAt) return { kind: "active", canPay: false, expiresAt: null };
  const t = parseTime(boostExpiresAt);
  if (t === null || t > now.getTime()) {
    return { kind: "active", canPay: false, expiresAt: boostExpiresAt };
  }
  return { kind: "available", canPay: true };
}

/** Milliseconds until a canceled subscription lapses (to refresh the UI), or null. */
export function msUntilSubscriptionEnds(
  state: SubscriptionUiState,
  now: Date = new Date()
): number | null {
  if (state.kind !== "canceling" || !state.endsAt) return null;
  const t = parseTime(state.endsAt);
  if (t === null) return null;
  return Math.max(0, t - now.getTime());
}

/** Milliseconds until the boost ends (for re-enabling the button), or null. */
export function msUntilBoostExpires(
  state: BoostUiState,
  now: Date = new Date()
): number | null {
  if (state.kind !== "active" || !state.expiresAt) return null;
  const t = parseTime(state.expiresAt);
  if (t === null) return null;
  return Math.max(0, t - now.getTime());
}

/** Verification state for the UI. */
export type VerificationUiState =
  | { kind: "verified"; canPay: false; verifiedUntil: string | null }
  | { kind: "pending"; canPay: false }
  | { kind: "rejected" | "none" | "expired"; canPay: true };

/** Verification state from billing data. */
export function verificationUiState(
  status: string | null | undefined,
  licenseVerifiedUntil: string | null | undefined,
  now: Date = new Date()
): VerificationUiState {
  if (status === "pending") return { kind: "pending", canPay: false };
  if (status === "verified") {
    const t = parseTime(licenseVerifiedUntil);
    if (t !== null && t <= now.getTime()) return { kind: "expired", canPay: true };
    return { kind: "verified", canPay: false, verifiedUntil: licenseVerifiedUntil ?? null };
  }
  if (status === "rejected") return { kind: "rejected", canPay: true };
  return { kind: "none", canPay: true };
}

/** Text key of a subscription state. */
export function subscriptionStatusKey(state: SubscriptionUiState): DictKey {
  switch (state.kind) {
    case "active":
      return "subscriptionActive";
    case "canceling":
      return "subscriptionCanceledPending";
    case "past_due":
      return "subscriptionStatusPastDue";
    case "canceled":
      return "subscriptionStatusCanceled";
    default:
      return "subscriptionStatusNone";
  }
}

/** Localized message for a 409 "already paid" API error code, if it is one. */
export function billingConflictKey(code: string | null | undefined): DictKey | null {
  switch (code) {
    case "SUBSCRIPTION_ALREADY_ACTIVE":
      return "errSUBSCRIPTION_ALREADY_ACTIVE";
    case "BOOST_ALREADY_ACTIVE":
      return "errBOOST_ALREADY_ACTIVE";
    case "VERIFICATION_ALREADY_PENDING":
      return "errVERIFICATION_ALREADY_PENDING";
    case "ALREADY_VERIFIED":
      return "errALREADY_VERIFIED";
    case "SUBSCRIPTION_NOT_ACTIVE":
      return "errSUBSCRIPTION_NOT_ACTIVE";
    case "SUBSCRIPTION_ALREADY_CANCELED":
      return "errSUBSCRIPTION_ALREADY_CANCELED";
    case "SUBSCRIPTION_NOT_CANCELED":
      return "errSUBSCRIPTION_NOT_CANCELED";
    case "NO_STRIPE_SUBSCRIPTION":
      return "errNO_STRIPE_SUBSCRIPTION";
    case "PLAN_REQUIRED":
      return "errPLAN_REQUIRED";
    default:
      return null;
  }
}

/** Date only, in RD time: "25 oct 2026" / "Oct 25, 2026". */
export function formatRdDate(iso: string, lang: Lang): string {
  return formatDrDate(iso, lang);
}

/**
 * Date + 12-hour time in RD time, regardless of the viewer's own time zone:
 * "26 sept 2026, 3:30 p. m." / "Sep 26, 2026, 3:30 PM".
 */
export function formatRdDateTime(iso: string, lang: Lang): string {
  return formatDrDateTime(iso, lang);
}

/**
 * Item 7 (updated for the item 20 plan): tell the doctor how each payment renews,
 * next to what they pay for.
 * - Plan: recurring every month or every year (by plan) until canceled. Full notice
 *   beside the pay button (before paying), a short reminder under the active status.
 *   Nothing while canceling: that state already says no more charges.
 * - Boost: one-time payment for 3 days, never renews (shown by the buy button).
 * - Exequátur verification: included in the plan (no separate payment); a lapsed or
 *   rejected verification is resubmitted at no cost.
 */
export function subscriptionRenewalNoticeKeys(
  state: SubscriptionUiState,
  plan: PlanInterval | null | undefined = "monthly"
): DictKey[] {
  if (state.kind === "canceling") return [];
  const renew: DictKey = plan === "yearly" ? "planAutoRenewYearly" : "planAutoRenewMonthly";
  if (state.kind === "active") return [renew];
  return [renew, "planCancelAnytime"];
}

/** Notice key for a boost payment. */
export function boostPaymentNoticeKey(state: BoostUiState): DictKey | null {
  return state.canPay ? "boostOneTimeNotice" : null;
}

/** Notice key for a verification payment. */
export function verificationPaymentNoticeKey(state: VerificationUiState): DictKey | null {
  if (state.canPay) return "verificationOneTimeNotice";
  if (state.kind === "verified") return "verificationNoAutoRenewNotice";
  return null;
}

/** Doctor area: the exequátur submit button says «Solicitar verificación de nuevo» after a rejection / expiry. */
export function verificationSubmitLabelKey(
  kind: string
): "resubmitVerification" | "submitVerification" {
  return kind === "rejected" || kind === "expired" ? "resubmitVerification" : "submitVerification";
}

/** Common rejection reasons shown in the doctor area (same list as the rejection email). */
export const VERIFICATION_REJECTION_REASON_KEYS = [
  "rejectReasonInvalid",
  "rejectReasonName",
  "rejectReasonExpired",
  "rejectReasonIncomplete",
  "rejectReasonSpecialty",
  "rejectReasonIdentity",
] as const;
