/**
 * Doctor Area billing UI state (item 5: no paying twice).
 *
 * Mirrors the API guards in apps/api/src/services/billingGuards.ts:
 * - Subscription: can pay unless subscriptionStatus === "active". A canceled
 *   subscription (item 6) stays active until the end of the paid period ("canceling"),
 *   so the subscribe button stays hidden until it lapses.
 * - Boost: can pay unless a boost is active (not expired).
 * - Exequátur verification: only "none" / "rejected" can pay. "pending" was paid and
 *   is under review; "verified" is done unless licenseVerifiedUntil has passed.
 */
import type { DictKey, Lang } from "../i18n/dict";

/** República Dominicana: UTC-4 all year (no DST). */
export const RD_TIME_ZONE = "America/Santo_Domingo";

function parseTime(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : t;
}

export type SubscriptionUiState =
  | { kind: "active"; canPay: false; renewsAt: string | null }
  | { kind: "canceling"; canPay: false; endsAt: string | null }
  | { kind: "none" | "past_due" | "canceled"; canPay: true };

export type SubscriptionCancelInfo = {
  cancelAtPeriodEnd?: boolean | null;
  endsAt?: string | null;
};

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

export type VerificationUiState =
  | { kind: "verified"; canPay: false; verifiedUntil: string | null }
  | { kind: "pending"; canPay: false }
  | { kind: "rejected" | "none" | "expired"; canPay: true };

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
    default:
      return null;
  }
}

type RdParts = { year: string; month: string; day: string; hour: number; minute: string };

function rdParts(d: Date, lang: Lang): RdParts {
  const locale = lang === "es" ? "es-DO" : "en-US";
  const parts = new Intl.DateTimeFormat(locale, {
    timeZone: RD_TIME_ZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    year: get("year"),
    month: get("month").replace(/\.$/, ""),
    day: get("day"),
    hour: Number(get("hour")) % 24,
    minute: get("minute"),
  };
}

/** Date only, in RD time: "25 oct 2026" / "Oct 25, 2026". */
export function formatRdDate(iso: string, lang: Lang): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = rdParts(d, lang);
  return lang === "es" ? `${p.day} ${p.month} ${p.year}` : `${p.month} ${p.day}, ${p.year}`;
}

/**
 * Date + 12-hour time in RD time, regardless of the viewer's own time zone:
 * "26 sep 2026, 3:30 p. m." / "Sep 26, 2026, 3:30 PM".
 */
export function formatRdDateTime(iso: string, lang: Lang): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = rdParts(d, lang);
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  const pm = p.hour >= 12;
  const suffix = lang === "es" ? (pm ? "p. m." : "a. m.") : pm ? "PM" : "AM";
  return `${formatRdDate(iso, lang)}, ${h12}:${p.minute} ${suffix}`;
}

/**
 * Item 7: tell the doctor how each payment renews, next to what they pay for.
 * - Subscription: recurring every month until canceled. Full notice beside the
 *   subscribe button (before paying), a short reminder under the active status.
 *   Nothing while canceling: that state already says no more charges.
 * - Boost: one-time payment for 24 hours, never renews (shown by the buy button).
 * - Exequátur verification: one-time RD$500 payment; approval sets
 *   licenseVerifiedUntil one year out and nothing charges again, so it must be
 *   renewed by paying again once it expires.
 */
export function subscriptionRenewalNoticeKey(state: SubscriptionUiState): DictKey | null {
  if (state.kind === "active") return "subscriptionAutoRenewNoticeShort";
  if (state.kind === "canceling") return null;
  return "subscriptionAutoRenewNotice";
}

export function boostPaymentNoticeKey(state: BoostUiState): DictKey | null {
  return state.canPay ? "boostOneTimeNotice" : null;
}

export function verificationPaymentNoticeKey(state: VerificationUiState): DictKey | null {
  if (state.canPay) return "verificationOneTimeNotice";
  if (state.kind === "verified") return "verificationNoAutoRenewNotice";
  return null;
}
