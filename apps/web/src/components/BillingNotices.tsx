/**
 * Billing notices for the doctor (free mode, past due, boost).
 */
import type { DictKey } from "../i18n/dict";
import {
  boostPaymentNoticeKey,
  subscriptionRenewalNoticeKeys,
  verificationPaymentNoticeKey,
  type BoostUiState,
  type SubscriptionUiState,
  type VerificationUiState,
} from "../utils/billingState";
import type { PlanInterval } from "../utils/planPricing";

type T = (key: DictKey) => string;

/**
 * "Se renueva automáticamente cada mes/año hasta que lo canceles." (items 7 + 20).
 * Prominent beside the pay button; a small reminder under the active status.
 */
export function SubscriptionRenewalNotice({
  state,
  t,
  plan = "monthly",
}: {
  state: SubscriptionUiState;
  t: T;
  plan?: PlanInterval | null;
}) {
  const keys = subscriptionRenewalNoticeKeys(state, plan);
  if (keys.length === 0) return null;
  const className = state.kind === "active" ? "muted small billing-notice-small" : "billing-renew-notice";
  return (
    <p className={className} data-notice="subscription-renewal">
      {keys.map((k) => t(k)).join(" ")}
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

/** Exequátur verification: included in the plan (no separate payment). */
export function VerificationPaymentNotice({ state, t }: { state: VerificationUiState; t: T }) {
  const key = verificationPaymentNoticeKey(state);
  if (!key) return null;
  return (
    <p className="muted small billing-notice-small" data-notice="verification-payment">
      {t(key)}
    </p>
  );
}
