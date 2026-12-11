/**
 * "Don't let a doctor pay twice" guards (item 5, updated for the item 20 plan).
 *
 * - Plan (subscription): no new checkout while subscriptionStatus === "active"
 *   (includes cancel-pending, which is still active until the period ends).
 * - Boost: only with an active plan (PLAN_REQUIRED), and no new purchase while the
 *   current boost has not expired.
 * - Exequátur verification is included in the plan (no separate payment). A doctor
 *   with an active plan may (re)submit the exequátur for review only when it is
 *   "none" / "rejected" / lapsed; "pending" is in review and "verified" is done.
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

type BillingConflictCode =
  | "SUBSCRIPTION_ALREADY_ACTIVE"
  | "BOOST_ALREADY_ACTIVE"
  | "VERIFICATION_ALREADY_PENDING"
  | "ALREADY_VERIFIED"
  | "SUBSCRIPTION_NOT_ACTIVE"
  | "SUBSCRIPTION_ALREADY_CANCELED"
  | "SUBSCRIPTION_NOT_CANCELED"
  | "NO_STRIPE_SUBSCRIPTION"
  | "PLAN_REQUIRED";

type BillingConflict = {
  code: BillingConflictCode;
  message: string;
  /** Extra state the client can use to refresh its UI. */
  details: Record<string, string | null>;
};

/** Billing action not allowed in the current state. */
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

/** Type guard for BillingConflictError. */
export function isBillingConflictError(err: unknown): err is BillingConflictError {
  return err instanceof BillingConflictError;
}

/** Why the doctor can't subscribe now, or null. */
export function subscriptionConflict(
  doc: { subscriptionStatus: string },
  renewsAt: string | null = null
): BillingConflict | null {
  if (doc.subscriptionStatus !== "active") return null;
  return {
    code: "SUBSCRIPTION_ALREADY_ACTIVE",
    message: "Ya tienes un plan activo. / You already have an active plan.",
    details: { subscriptionStatus: "active", subscriptionRenewsAt: renewsAt },
  };
}

/** Why the doctor can't buy a boost now, or null. */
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

/** Boost (and exequátur resubmission) need an active DoctoresRD plan. */
export function planRequiredConflict(doc: { subscriptionStatus: string }): BillingConflict | null {
  if (doc.subscriptionStatus === "active") return null;
  return {
    code: "PLAN_REQUIRED",
    message:
      "Necesitas un plan activo para esto. Activa tu plan primero. / You need an active plan for this. Activate your plan first.",
    details: { subscriptionStatus: doc.subscriptionStatus },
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

/** Does the doctor have an exequátur number on file? (Admin can approve without one, PR #98.) */
export function hasExequatur(doc: { exequaturNumber?: string | null }): boolean {
  return typeof doc.exequaturNumber === "string" && doc.exequaturNumber.trim().length > 0;
}

/** Why verification can't be requested now, or null. */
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

/** Why the subscription can't be cancelled, or null. */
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

/** Why the subscription can't be reactivated, or null. */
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

/** Throws the conflict if there is one. */
export function assertNoConflict(conflict: BillingConflict | null): void {
  if (conflict) throw new BillingConflictError(conflict);
}
