/** Exequátur verification card. Split out of DoctorAreaPage.tsx (pure refactor, no behavior change). */
import { FREE_MODE } from "../utils/freeMode";
import { api } from "../api/client";
import { StatusMessage } from "../components/StatusMessage";
import { VerificationPaymentNotice } from "../components/BillingNotices";
import type { DoctorSummary } from "../types";
import { formatRdDate, VERIFICATION_REJECTION_REASON_KEYS, verificationSubmitLabelKey } from "../utils/billingState";
import type { DoctorAreaView } from "./useDoctorArea";

/** Exequátur verification section. */
export function DoctorAreaVerificationSection({ v }: { v: DoctorAreaView }) {
  const { billing, doctor, exequaturFields, exequaturNumber, exequaturSpecialtyId, handleBillingError, lang, planActive, setBilling, setDoctor, setJustRegistered, setVerifyBusy, setVerifyErr, setVerifyMsg, t, token, verifyBusy, verifyErr, verifyMsg, verifyState } = v;
  return (
    <section className="card" id="verification">
      <h2>{t("verifyLicense")}</h2>
      <p className="muted small">{t(FREE_MODE ? "freeExequaturFee" : "exequaturFee")}</p>
      {verifyState.kind === "verified" ? (
        <>
          <p className="billing-state-on">
            <strong>✓ {t("verificationVerified")}</strong>
            {verifyState.verifiedUntil ? (
              <span className="muted small">
                {` · ${t("verifiedUntil")}: ${formatRdDate(verifyState.verifiedUntil, lang)}`}
              </span>
            ) : null}
          </p>
          {!FREE_MODE && <VerificationPaymentNotice state={verifyState} t={t} />}
          {!(doctor.exequaturNumber ?? "").trim() && (
            // Approved without an exequátur (admin "Sin exequátur"): adding the number
            // keeps the doctor verified and published; it unlocks Buscar Paciente.
            <form
              className="stack-form"
              data-testid="exequatur-add-verified"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!token) return;
                setVerifyBusy(true);
                setVerifyErr(null);
                setVerifyMsg(null);
                try {
                  const res = await api.resubmitVerification(token, {
                    exequaturNumber: exequaturNumber.trim(),
                    specialtyId: exequaturSpecialtyId || doctor.specialtyId,
                  });
                  setDoctor((prev) =>
                    prev
                      ? {
                          ...prev,
                          verificationStatus: res.verificationStatus as DoctorSummary["verificationStatus"],
                          exequaturNumber: res.exequaturNumber ?? undefined,
                          exequaturSpecialtyId: res.exequaturSpecialtyId ?? undefined,
                        }
                      : prev
                  );
                  setVerifyMsg(t("exequaturAddedOk"));
                } catch (err) {
                  handleBillingError(err, setVerifyErr);
                } finally {
                  setVerifyBusy(false);
                }
              }}
            >
              <StatusMessage kind="error">{t("exequaturMissingVerified")}</StatusMessage>
              {exequaturFields("add")}
              <button type="submit" className="btn btn-primary" disabled={verifyBusy}>
                {verifyBusy ? t("loading") : t("exequaturAddSubmit")}
              </button>
            </form>
          )}
          {verifyMsg && <StatusMessage kind="success">{verifyMsg}</StatusMessage>}
        </>
      ) : verifyState.kind === "pending" ? (
        <div className="billing-state-review">
          <p>
            <strong>⏳ {t("verificationInReview")}</strong>
          </p>
          <p className="muted small">{t("verificationInReviewHint")}</p>
        </div>
      ) : (
        <>
          {verifyState.kind === "rejected" && (
            <div className="billing-state-review" data-testid="verification-rejected">
              <StatusMessage kind="error">{t("verificationRejectedTitle")}</StatusMessage>
              <p className="muted small">{t("verificationRejectedHint")}</p>
              <ul className="muted small">
                {VERIFICATION_REJECTION_REASON_KEYS.map((k) => (
                  <li key={k}>{t(k)}</li>
                ))}
              </ul>
            </div>
          )}
          {verifyState.kind === "expired" && (
            <StatusMessage kind="error">{t("verificationExpired")}</StatusMessage>
          )}
          {planActive || FREE_MODE ? (
            <form
              className="stack-form"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!token) return;
                setVerifyBusy(true);
                setVerifyErr(null);
                setVerifyMsg(null);
                try {
                  const body = {
                    exequaturNumber: exequaturNumber.trim(),
                    specialtyId: exequaturSpecialtyId || doctor.specialtyId,
                  };
                  // Free plan on an API that predates FREE_MODE (no `freeMode` in its
                  // billing status): it only accepts the exequátur with a plan, and in
                  // fake billing the plan costs nothing — so send it that way.
                  if (FREE_MODE && !planActive && billing?.freeMode !== true && billing?.mode === "fake") {
                    const sub = await api.subscribe(token, { plan: "monthly", ...body });
                    if (sub.mode === "fake") {
                      setBilling(sub.status);
                      setDoctor((prev) =>
                        prev
                          ? {
                              ...prev,
                              subscriptionStatus: sub.status.subscriptionStatus as DoctorSummary["subscriptionStatus"],
                              verificationStatus: (sub.status.verificationStatus ?? "pending") as DoctorSummary["verificationStatus"],
                              exequaturNumber: body.exequaturNumber,
                              exequaturSpecialtyId: body.specialtyId ?? undefined,
                            }
                          : prev
                      );
                      setJustRegistered(false);
                      setVerifyMsg(t("verifyLicenseOk"));
                      return;
                    }
                  }
                  const res = await api.resubmitVerification(token, body);
                  setDoctor((prev) =>
                    prev
                      ? {
                          ...prev,
                          verificationStatus: res.verificationStatus as DoctorSummary["verificationStatus"],
                          exequaturNumber: res.exequaturNumber ?? undefined,
                          exequaturSpecialtyId: res.exequaturSpecialtyId ?? undefined,
                        }
                      : prev
                  );
                  setVerifyMsg(t("verifyLicenseOk"));
                } catch (err) {
                  handleBillingError(err, setVerifyErr);
                } finally {
                  setVerifyBusy(false);
                }
              }}
            >
              {exequaturFields("verify")}
              <p className="muted small exequatur-disclaimer">{t("exequaturDisclaimer")}</p>
              {!FREE_MODE && <VerificationPaymentNotice state={verifyState} t={t} />}
              <button type="submit" className="btn btn-primary" disabled={verifyBusy}>
                {verifyBusy ? t("loading") : t(verificationSubmitLabelKey(verifyState.kind))}
              </button>
            </form>
          ) : (
            <>
              <p className="muted small">{t("verificationNeedsPlan")}</p>
              <p className="muted small exequatur-disclaimer">{t("exequaturDisclaimer")}</p>
              <a className="btn btn-secondary" href="#plan">
                {t("inactiveBannerCta")}
              </a>
            </>
          )}
        </>
      )}
      {verifyMsg && verifyState.kind === "pending" && (
        <StatusMessage kind="success">{verifyMsg}</StatusMessage>
      )}
      {verifyErr && <StatusMessage kind="error">{verifyErr}</StatusMessage>}
    </section>
  );
}
