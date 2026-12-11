/** Split out of billing.ts (pure refactor, no behavior change). Exequátur verification resubmission and admin resolution. */
import { getDoctor, specialties } from "../data/fake";
import { logPaymentEvent } from "../data/billingStore";
import { assertNoConflict, hasExequatur, isVerificationCurrent, planRequiredConflict, verificationConflict } from "./billingGuards";
import { isFreeMode } from "./freeMode";
import { requireDoctor, resolvePlanExequatur, submitVerification, type ExequaturInput } from "./billing";

/**
 * (Re)submit the exequátur for admin review (item 20). Free: verification is included
 * in the plan, so this needs an active plan and is only allowed when the verification
 * is none / rejected / lapsed. Pending (in review) or verified → 409.
 */
export function resubmitVerification(
  doctorId: string,
  input: ExequaturInput,
  now: Date = new Date()
) {
  const doc = requireDoctor(doctorId);
  // Verified (e.g. admin-approved "Sin exequátur") but no number on file: just record
  // the number. Stays verified and published — no new review, no unpublishing.
  if (isVerificationCurrent(doc, now) && !hasExequatur(doc)) {
    const exequaturNumber = String(input.exequaturNumber ?? "").trim();
    const specialtyId = String(input.specialtyId || doc.exequaturSpecialtyId || doc.specialtyId || "").trim();
    if (!exequaturNumber) {
      throw Object.assign(new Error("Escribe tu número de exequátur. / Enter your exequátur number."), {
        code: "MISSING_FIELDS",
      });
    }
    if (exequaturNumber.length > 40) {
      throw Object.assign(new Error("exequaturNumber is too long"), { code: "MISSING_FIELDS" });
    }
    if (specialtyId && !specialties.some((s) => s.id === specialtyId)) {
      throw Object.assign(new Error("Invalid specialtyId"), { code: "INVALID_SPECIALTY" });
    }
    doc.exequaturNumber = exequaturNumber;
    if (specialtyId) doc.exequaturSpecialtyId = specialtyId;
    logPaymentEvent({
      doctorId: doc.id,
      type: "verification.exequatur_added",
      payload: { exequaturNumber, specialtyId: specialtyId || null, verificationStatus: doc.verificationStatus },
    });
    return {
      verificationStatus: doc.verificationStatus,
      exequaturNumber: doc.exequaturNumber ?? null,
      exequaturSpecialtyId: doc.exequaturSpecialtyId ?? null,
      message: "Exequátur guardado. / Exequátur saved.",
    };
  }
  // Free plan: no plan needed to send the exequátur for admin review.
  if (!isFreeMode()) assertNoConflict(planRequiredConflict(doc));
  assertNoConflict(verificationConflict(doc, now));
  const exequatur = resolvePlanExequatur(doc, input, now);
  if (exequatur) submitVerification(doc, exequatur, "resubmit");
  return {
    verificationStatus: doc.verificationStatus,
    exequaturNumber: doc.exequaturNumber ?? null,
    exequaturSpecialtyId: doc.exequaturSpecialtyId ?? null,
    message:
      "Exequátur enviado. Verificación pendiente de aprobación (incluida en tu plan). / Exequátur submitted. Verification pending approval (included in your plan).",
  };
}

/** Admin approves or rejects a doctor's verification. */
export function adminResolveVerification(
  doctorId: string,
  action: "approve" | "reject"
) {
  const doc = getDoctor(doctorId);
  if (!doc) throw Object.assign(new Error("Doctor not found"), { code: "DOCTOR_NOT_FOUND" });
  // PR #98 intentionally permits manual review of the "Sin exequátur"
  // queue. All other decisions require a newly submitted pending request.
  const manualReview = doc.verificationStatus === "none" && !hasExequatur(doc);
  if (doc.verificationStatus !== "pending" && !manualReview) {
    throw Object.assign(new Error("Esta verificación ya fue resuelta. Revisa una solicitud nueva."), {
      code: "VERIFICATION_NOT_PENDING",
    });
  }
  if (action === "approve") {
    doc.verificationStatus = "verified";
    const until = new Date();
    until.setFullYear(until.getFullYear() + 1);
    doc.licenseVerifiedUntil = until.toISOString();
  } else if (action === "reject") {
    doc.verificationStatus = "rejected";
  } else {
    throw Object.assign(new Error("action must be approve or reject"), {
      code: "INVALID_ACTION",
    });
  }
  logPaymentEvent({
    doctorId,
    type: `admin.verification.${action}`,
    payload: {
      verificationStatus: doc.verificationStatus,
      licenseVerifiedUntil: doc.licenseVerifiedUntil ?? null,
    },
  });
  return doc;
}
