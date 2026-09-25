import type { DictKey } from "../i18n/dict";
import {
  boostPaymentNoticeKey,
  subscriptionRenewalNoticeKey,
  verificationPaymentNoticeKey,
  type BoostUiState,
  type SubscriptionUiState,
  type VerificationUiState,
} from "../utils/billingState";

type T = (key: DictKey) => string;

/**
 * Item 7: "the subscription is charged automatically every month until you cancel".
 * Prominent beside the subscribe button; a small reminder under the active status.
 */
export function SubscriptionRenewalNotice({ state, t }: { state: SubscriptionUiState; t: T }) {
  const key = subscriptionRenewalNoticeKey(state);
  if (!key) return null;
  const className = state.kind === "active" ? "muted small billing-notice-small" : "billing-renew-notice";
  return (
    <p className={className} data-notice="subscription-renewal">
      {t(key)}
    </p>
  );
}

/** Boost is a one-time payment ("Pago único, no se renueva"). */
export function BoostPaymentNotice({ state, t }: { state: BoostUiState; t: T }) {
  const key = boostPaymentNoticeKey(state);
  if (!key) return null;
  return (
    <p className="small billing-notice-small billing-one-time" data-notice="boost-one-time">
      {t(key)}
    </p>
  );
}

/** Exequátur verification: one-time payment, valid one year, renewed by paying again. */
export function VerificationPaymentNotice({ state, t }: { state: VerificationUiState; t: T }) {
  const key = verificationPaymentNoticeKey(state);
  if (!key) return null;
  return (
    <p className="muted small billing-notice-small" data-notice="verification-payment">
      {t(key)}
    </p>
  );
}
