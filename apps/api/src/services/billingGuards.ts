/**
 * "Don't let a doctor pay twice" guards (item 5).
 *
 * - Subscription: no new checkout while subscriptionStatus === "active".
 * - Boost: no new purchase while the current boost has not expired.
 * - Exequátur verification: only "none" or "rejected" may pay. "pending" was already
 *   paid and awaits admin review; "verified" is done (unless the verification has
 *   lapsed, i.e. licenseVerifiedUntil is in the past, which allows a renewal).
 *
 * Cancel / reactivate (item 6):
 * - Cancel only while active and not already cancel-pending.
 * - Reactivate only while active and cancel-pending (before the period ends). After
 *   it lapses the doctor subscribes again instead.
 *
 * Each guard returns null when payment is allowed, or a BillingConflict that the
 * route turns into HTTP 409.
 */
import { isBoostActive } from "./boostFairness";

export type BillingConflictCode =
  | "SUBSCRIPTION_ALREADY_ACTIVE"
  | "BOOST_ALREADY_ACTIVE"
  | "VERIFICATION_ALREADY_PENDING"
  | "ALREADY_VERIFIED"
  | "SUBSCRIPTION_NOT_ACTIVE"
  | "SUBSCRIPTION_ALREADY_CANCELED"
  | "SUBSCRIPTION_NOT_CANCELED"
  | "NO_STRIPE_SUBSCRIPTION";

export type BillingConflict = {
  code: BillingConflictCode;
  message: string;
  /** Extra state the client can use to refresh its UI. */
  details: Record<string, string | null>;
};

export class BillingConflictError extends Error {
  readonly code: BillingConflictCode;
  readonly status = 409;
  readonly details: Record<string, string | null>;

  constructor(conflict: BillingConflict) {
    super(conflict.message);
    this.name = "BillingConflictError";
    this.code = conflict.code;
    this.details = conflict.details;
  }
}

export function isBillingConflictError(err: unknown): err is BillingConflictError {
  return err instanceof BillingConflictError;
}

export function subscriptionConflict(
  doc: { subscriptionStatus: string },
  renewsAt: string | null = null
): BillingConflict | null {
  if (doc.subscriptionStatus !== "active") return null;
  return {
    code: "SUBSCRIPTION_ALREADY_ACTIVE",
    message: "Ya tienes una suscripción activa. / You already have an active subscription.",
    details: { subscriptionStatus: "active", subscriptionRenewsAt: renewsAt },
  };
}

export function boostConflict(
  doc: { isBoosted: boolean; boostExpiresAt?: string | null },
  now: Date = new Date()
): BillingConflict | null {
  if (!isBoostActive(doc.isBoosted, doc.boostExpiresAt ?? null, now)) return null;
  return {
    code: "BOOST_ALREADY_ACTIVE",
    message: "Ya tienes un boost activo. / You already have an active boost.",
    details: { boostExpiresAt: doc.boostExpiresAt ?? null },
  };
}

/** True while an exequátur verification is approved and not lapsed. */
export function isVerificationCurrent(
  doc: { verificationStatus?: string; licenseVerifiedUntil?: string | null },
  now: Date = new Date()
): boolean {
  if (doc.verificationStatus !== "verified") return false;
  if (!doc.licenseVerifiedUntil) return true;
  const until = new Date(doc.licenseVerifiedUntil);
  if (Number.isNaN(until.getTime())) return true;
  return until.getTime() > now.getTime();
}

export function verificationConflict(
  doc: { verificationStatus?: string; licenseVerifiedUntil?: string | null },
  now: Date = new Date()
): BillingConflict | null {
  if (doc.verificationStatus === "pending") {
    return {
      code: "VERIFICATION_ALREADY_PENDING",
      message:
        "Tu verificación ya está en revisión. / Your verification is already under review.",
      details: { verificationStatus: "pending" },
    };
  }
  if (isVerificationCurrent(doc, now)) {
    return {
      code: "ALREADY_VERIFIED",
      message: "Tu exequátur ya está verificado. / Your exequátur is already verified.",
      details: {
        verificationStatus: "verified",
        licenseVerifiedUntil: doc.licenseVerifiedUntil ?? null,
      },
    };
  }
  return null;
}

type SubscriptionState = {
  subscriptionStatus: string;
};

type SubscriptionRecordLike = {
  cancelAtPeriodEnd?: boolean;
  renewsAt?: string | null;
};

export function cancelSubscriptionConflict(
  doc: SubscriptionState,
  rec: SubscriptionRecordLike
): BillingConflict | null {
  if (doc.subscriptionStatus !== "active") {
    return {
      code: "SUBSCRIPTION_NOT_ACTIVE",
      message: "No tienes una suscripción activa. / You don't have an active subscription.",
      details: { subscriptionStatus: doc.subscriptionStatus },
    };
  }
  if (rec.cancelAtPeriodEnd) {
    return {
      code: "SUBSCRIPTION_ALREADY_CANCELED",
      message:
        "Tu suscripción ya está cancelada. / Your subscription is already canceled.",
      details: { subscriptionStatus: "active", subscriptionEndsAt: rec.renewsAt ?? null },
    };
  }
  return null;
}

export function reactivateSubscriptionConflict(
  doc: SubscriptionState,
  rec: SubscriptionRecordLike
): BillingConflict | null {
  if (doc.subscriptionStatus !== "active") {
    return {
      code: "SUBSCRIPTION_NOT_ACTIVE",
      message:
        "Tu suscripción ya terminó; suscríbete de nuevo. / Your subscription has ended; subscribe again.",
      details: { subscriptionStatus: doc.subscriptionStatus },
    };
  }
  if (!rec.cancelAtPeriodEnd) {
    return {
      code: "SUBSCRIPTION_NOT_CANCELED",
      message:
        "Tu suscripción no está cancelada. / Your subscription is not canceled.",
      details: { subscriptionStatus: "active", subscriptionRenewsAt: rec.renewsAt ?? null },
    };
  }
  return null;
}

export function assertNoConflict(conflict: BillingConflict | null): void {
  if (conflict) throw new BillingConflictError(conflict);
}
