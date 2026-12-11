/** Plan / billing card (subscribe, boost, cancel/reactivate). Split out of DoctorAreaPage.tsx (pure refactor, no behavior change). */
import { Link } from "react-router-dom";
import { FREE_MODE } from "../utils/freeMode";
import { StatusMessage } from "../components/StatusMessage";
import { BoostPaymentNotice, SubscriptionRenewalNotice } from "../components/BillingNotices";
import { formatRdDate, formatRdDateTime, subscriptionStatusKey } from "../utils/billingState";
import { fillTemplate } from "../utils/bookingCancel";
import type { DoctorAreaView } from "./useDoctorArea";
import { FiscalReceipts } from "../facturacion/FiscalReceipts";

/** Plan section of the doctor area. */
export function DoctorAreaPlanSection({ v }: { v: DoctorAreaView }) {
  const { billing, billingBusy, billingErr, billingMsg, boostState, changeSubscription, doctor, exequaturFields, lang, planActive, planChoice, planOnFile, planSummary, publiclyVisible, runBilling, setBillingErr, setBillingMsg, setPlanChoice, setSubCancelOpen, subCancelOpen, subChangeBusy, subState, t, verifyState } = v;
  return (
    <section className="card" id="plan">
      <div className="billing-head">
        <h2>{t(FREE_MODE ? "freePlanTitle" : "billing")}</h2>
        <Link to={`/doctors/${doctor.id}`} className="btn btn-secondary btn-small">
          {t("viewMyProfile")}
        </Link>
      </div>
      {FREE_MODE ? (
        <div className="billing-free" data-testid="free-plan-notice">
          <p>
            <strong>{t("freePlanNotice")}</strong>
          </p>
          <p className={publiclyVisible ? "billing-state-on" : "muted small"}>
            {publiclyVisible ? `✓ ${t("freePublicYes")}` : t("freePublicNo")}
          </p>
        </div>
      ) : (
      <div className="billing-states">
        <div className="billing-state billing-plan">
          <h3>{t("subscription")}</h3>
          {subState.kind === "active" ? (
            <>
              <p className="billing-state-on">
                <strong>✓ {t("subscriptionActive")}</strong>
                {planOnFile ? <span className="small">{` · ${planSummary(planOnFile)}`}</span> : null}
                {subState.renewsAt ? (
                  <span className="muted small">
                    {" · "}
                    {fillTemplate(t("subscriptionRenewsOn"), {
                      date: formatRdDate(subState.renewsAt, lang),
                    })}
                  </span>
                ) : null}
              </p>
              <p className="muted small">✓ {t("planIncludesVerification")}</p>
              <SubscriptionRenewalNotice state={subState} t={t} plan={planOnFile} />
              {!subCancelOpen ? (
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={subChangeBusy || billingBusy}
                  onClick={() => {
                    setBillingMsg(null);
                    setBillingErr(null);
                    setSubCancelOpen(true);
                  }}
                >
                  {t("cancelSubscription")}
                </button>
              ) : (
                <div
                  className="cancel-booking-panel subscription-cancel-panel"
                  role="group"
                  aria-label={t("cancelSubscription")}
                >
                  <p>
                    <strong>{t("cancelSubscriptionConfirmTitle")}</strong>
                  </p>
                  <p className="small">
                    {subState.renewsAt
                      ? fillTemplate(t("cancelSubscriptionConfirmBody"), {
                          date: formatRdDate(subState.renewsAt, lang),
                        })
                      : t("cancelSubscriptionConfirmBodyNoDate")}
                  </p>
                  <p className="muted small">{t("cancelSubscriptionConfirmUndo")}</p>
                  <div className="cancel-booking-actions">
                    <button
                      type="button"
                      className="btn btn-danger-solid"
                      disabled={subChangeBusy}
                      onClick={() => void changeSubscription("cancel")}
                    >
                      {subChangeBusy ? t("cancellingSubscription") : t("confirmCancelSubscription")}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={subChangeBusy}
                      onClick={() => setSubCancelOpen(false)}
                    >
                      {t("keepSubscription")}
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : subState.kind === "canceling" ? (
            <>
              <p className="billing-state-canceling">
                <strong>{t("subscriptionCanceledPending")}</strong>
                {planOnFile ? <span className="small">{` · ${planSummary(planOnFile)}`}</span> : null}
                {subState.endsAt ? (
                  <span className="small">
                    {" · "}
                    {fillTemplate(t("subscriptionActiveUntil"), {
                      date: formatRdDate(subState.endsAt, lang),
                    })}
                  </span>
                ) : null}
              </p>
              <p className="muted small">
                {subState.endsAt ? t("subscriptionCanceledHint") : t("subscriptionCanceledHintNoDate")}
              </p>
              <button
                type="button"
                className="btn btn-primary"
                disabled={subChangeBusy}
                onClick={() => void changeSubscription("reactivate")}
              >
                {subChangeBusy ? t("reactivatingSubscription") : t("reactivateSubscription")}
              </button>
            </>
          ) : (
            <form
              className="stack-form plan-chooser"
              onSubmit={(e) => {
                e.preventDefault();
                void runBilling("subscribe");
              }}
            >
              <p className="muted small">
                <strong>{t(subscriptionStatusKey(subState))}</strong>
              </p>
              {subState.kind === "past_due" && billing?.paymentGraceUntil && publiclyVisible ? (
                <StatusMessage kind="error">
                  {fillTemplate(t("pastDueGraceNotice"), {
                    date: formatRdDate(billing.paymentGraceUntil, lang),
                  })}
                </StatusMessage>
              ) : subState.kind === "past_due" ? (
                <StatusMessage kind="error">{t("pastDueInactiveNotice")}</StatusMessage>
              ) : (
                <StatusMessage kind="error">{t("profileNotPublic")}</StatusMessage>
              )}
              <p className="muted small">{t("subscribeHint")}</p>
              <fieldset className="plan-options">
                <legend>{t("planChooseTitle")}</legend>
                {(["monthly", "yearly"] as const).map((p) => (
                  <label
                    key={p}
                    className={`plan-option${planChoice === p ? " is-selected" : ""}`}
                  >
                    <input
                      type="radio"
                      name="plan-interval"
                      value={p}
                      checked={planChoice === p}
                      onChange={() => setPlanChoice(p)}
                    />
                    <span className="plan-option-body">
                      <span className="plan-option-name">
                        {p === "yearly" ? t("planYearlyLabel") : t("planMonthlyLabel")}
                      </span>
                      <span className="plan-option-price">
                        {p === "yearly" ? t("planYearlyPrice") : t("planMonthlyPrice")}
                      </span>
                      {p === "yearly" ? (
                        <>
                          <span className="plan-option-badge">{t("planYearlySavings")}</span>
                          <span className="muted small">{t("planYearlyEquivalent")}</span>
                        </>
                      ) : null}
                    </span>
                  </label>
                ))}
              </fieldset>
              <p className="plan-includes">✓ {t("planIncludesVerification")}</p>
              {verifyState.canPay ? (
                <>
                  <p className="muted small">{t("planExequaturHint")}</p>
                  {exequaturFields("plan")}
                </>
              ) : (
                <p className="muted small">
                  {fillTemplate(t("planExequaturOnFile"), {
                    status:
                      verifyState.kind === "verified"
                        ? t("verificationVerified")
                        : t("verificationInReview"),
                  })}
                </p>
              )}
              <SubscriptionRenewalNotice state={subState} t={t} plan={planChoice} />
              <button type="submit" className="btn btn-primary" disabled={billingBusy}>
                {billingBusy
                  ? t("loading")
                  : planChoice === "yearly"
                    ? t("planPayYearly")
                    : t("planPayMonthly")}
              </button>
            </form>
          )}
        </div>
        <div className="billing-state">
          <h3>{t("boostStatus")}</h3>
          {boostState.kind === "active" ? (
            <>
              <p className="billing-state-on">
                <strong>
                  ✓{" "}
                  {boostState.expiresAt
                    ? fillTemplate(t("boostActiveUntil"), {
                        date: formatRdDateTime(boostState.expiresAt, lang),
                      })
                    : t("boostActive")}
                </strong>
              </p>
              <p className="muted small">{t("boostActiveHint")}</p>
            </>
          ) : (
            <>
              <p className="muted small">
                <strong>{t("boostInactive")}</strong>
              </p>
              <p className="muted small">{t("boostHint")}</p>
              <BoostPaymentNotice state={boostState} t={t} />
              {!planActive ? <p className="muted small">{t("boostNeedsPlan")}</p> : null}
              <button
                type="button"
                className="btn btn-secondary"
                disabled={billingBusy || !planActive}
                onClick={() => void runBilling("boost")}
              >
                {billingBusy ? t("loading") : t("buyBoost")}
              </button>
            </>
          )}
        </div>
      </div>
      )}
      {billing?.mode === "fake" && !FREE_MODE && billing?.freeMode !== true ? (
        <p className="muted small">{t("billingTestModeNote")}</p>
      ) : null}
      <FiscalReceipts token={v.token} showTaxIdForm={!FREE_MODE} />
      {billingErr && <StatusMessage kind="error">{billingErr}</StatusMessage>}
      {billingMsg && (
        <StatusMessage kind="success">{billingMsg}</StatusMessage>
      )}
    </section>
  );
}
