/**
 * Pharmacy/laboratory profile and subscription.
 */
import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { FREE_MODE } from "../utils/freeMode";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { emrApi, fileToBase64, type FacilityMe } from "../api/emr";
import { StatusMessage } from "../components/StatusMessage";
import { FacilityAlertsSection } from "../components/FacilityAlerts";
import { clearAccountSession, logoutAccount, getAccountToken, profilePathFor } from "../auth/accountSession";
import { useI18n } from "../i18n/context";
import type { DictKey } from "../i18n/dict";
import { formatDate } from "../utils/formatTime";
import { formatDrDate } from "../utils/drTime";
import { formatRnc, normalizeRnc, type FacilityKind } from "../utils/emr";
import { Icon } from "../components/Icon";

const SUB_LABEL: Record<string, DictKey> = {
  active: "subActive",
  none: "subNone",
  past_due: "subPastDue",
  canceled: "subCanceled",
};
const VERIFICATION_LABEL: Record<string, DictKey> = {
  none: "licenseVerificationNone",
  pending: "licenseVerificationPending",
  verified: "licenseVerificationVerified",
  rejected: "licenseVerificationRejected",
};

/** /farmacia and /laboratorio — location profile + subscription (RD$ per month per location). */
export function FacilityProfilePage({ kind }: { kind: FacilityKind }) {
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const token = getAccountToken(kind);
  const tipo = kind === "pharmacy" ? "farmacia" : "laboratorio";
  const [me, setMe] = useState<FacilityMe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editingIds, setEditingIds] = useState(false);
  const [ids, setIds] = useState({ rnc: "", registroMercantil: "", licenseNumber: "" });
  const [idsError, setIdsError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      setMe(await emrApi.facilityMe(token));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearAccountSession();
        navigate(`/login?tipo=${tipo}`, { replace: true });
        return;
      }
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    }
  }, [token, navigate, t, tipo]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (params.get("billing") === "success") setNotice(t("billingStripeReturnOk"));
  }, [params, t]);

  if (!token) return <Navigate to={`/login?tipo=${tipo}`} replace />;

  async function onActivate() {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      const res = await emrApi.facilityCheckout(token, profilePathFor(kind));
      if (res.mode === "stripe") {
        window.location.assign(res.checkoutUrl);
        return;
      }
      setNotice(res.message);
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  async function onPhoto(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !token) return;
    setBusy(true);
    try {
      const { photoUrl } = await emrApi.facilityPhoto(token, await fileToBase64(file));
      setMe((prev) => (prev ? { ...prev, photoUrl } : prev));
      setNotice(t("photoUpdated"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  }

  async function onSaveIds(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    setIdsError(null);
    if (!normalizeRnc(ids.rnc)) {
      setIdsError(t("facilityRncInvalid"));
      return;
    }
    if (!ids.licenseNumber.trim()) {
      setIdsError(t("facilityLicenseRequired"));
      return;
    }
    setBusy(true);
    try {
      setMe(
        await emrApi.facilityUpdate(token, {
          rnc: ids.rnc,
          registroMercantil: ids.registroMercantil.trim() || null,
          licenseNumber: ids.licenseNumber.trim(),
        })
      );
      setEditingIds(false);
      setNotice(t("facilityIdsSaved"));
    } catch (err) {
      setIdsError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusy(false);
    }
  }

  function logout() {
    logoutAccount();
    navigate("/", { replace: true });
  }

  const billing = me?.billing;
  const status = billing?.subscriptionStatus ?? "none";
  return (
    <div className="page emr-page">
      <div className="page-head">
        <h1>{t(kind === "pharmacy" ? "facilityProfileTitlePharmacy" : "facilityProfileTitleLab")}</h1>
        <button type="button" className="btn btn-secondary" onClick={logout}>
          {t("logout")}
        </button>
      </div>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {notice && <StatusMessage kind="success">{notice}</StatusMessage>}
      {!me && !error && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
      {me && billing && (
        <>
          <section className="card emr-profile" aria-label={me.name}>
            <div className="emr-profile__photo">
              {me.photoUrl ? <img src={me.photoUrl} alt="" /> : <span aria-hidden><Icon name={kind === "pharmacy" ? "pill" : "flask"} size={28} /></span>}
              <label className="btn btn-secondary btn-small">
                {t("changePhoto")}
                <input type="file" accept="image/jpeg,image/png,image/webp" onChange={onPhoto} disabled={busy} hidden />
              </label>
            </div>
            <dl className="emr-facts">
              <dt>{t("facilityName")}</dt>
              <dd>{me.name}</dd>
              <dt>{t("facilityAddress")}</dt>
              <dd>{[me.address, me.city].filter(Boolean).join(", ")}</dd>
              <dt>{t("phone")}</dt>
              <dd>{me.phone}</dd>
              <dt>{t("email")}</dt>
              <dd>{me.email}</dd>
            </dl>
          </section>

          <section
            className={`card facility-verification facility-verification--${me.verificationStatus}`}
            aria-labelledby="verificacion"
            data-verification={me.verificationStatus}
          >
            <div className="page-head">
              <h2 id="verificacion" className="section-title">
                {t("facilityIdsTitle")}
              </h2>
              {!editingIds && (
                <button
                  type="button"
                  className="btn btn-secondary btn-small"
                  onClick={() => {
                    setIds({
                      rnc: me.rnc ? formatRnc(me.rnc) : "",
                      registroMercantil: me.registroMercantil ?? "",
                      licenseNumber: me.licenseNumber ?? "",
                    });
                    setIdsError(null);
                    setNotice(null);
                    setEditingIds(true);
                  }}
                >
                  {t("facilityIdsEdit")}
                </button>
              )}
            </div>
            <p>
              <strong>{t("facilityVerification")}:</strong>{" "}
              <span className={`emr-status emr-status--${me.licenseExpired ? "expired" : me.verificationStatus}`}>
                {me.licenseExpired
                  ? t("licenseVerificationExpired")
                  : t(VERIFICATION_LABEL[me.verificationStatus] ?? "licenseVerificationNone")}
              </span>
            </p>
            {me.verificationStatus === "verified" && me.licenseExpired ? (
              <StatusMessage kind="error">
                <span data-testid="license-expired">
                  {t("facilityLicenseExpired").replace(
                    "{date}",
                    me.licenseVerifiedUntil ? formatDrDate(me.licenseVerifiedUntil, lang, "medium") : "—"
                  )}
                </span>
              </StatusMessage>
            ) : me.verificationStatus === "verified" ? (
              <>
                <p className="muted small">{t("facilityVerificationVerifiedNote")}</p>
                {me.licenseVerifiedUntil && (
                  <p className="small" data-testid="license-until">
                    {t("facilityLicenseUntil").replace("{date}", formatDrDate(me.licenseVerifiedUntil, lang, "medium"))}
                  </p>
                )}
              </>
            ) : me.verificationStatus === "rejected" ? (
              <StatusMessage kind="error">
                {t("facilityVerificationRejectedNote").replace("{note}", me.verificationNote ?? "—")}
              </StatusMessage>
            ) : (
              <StatusMessage kind="empty">{t("facilityVerificationPendingNote")}</StatusMessage>
            )}
            {!editingIds && (
              <dl className="emr-facts">
                <dt>RNC</dt>
                <dd>{me.rnc ? formatRnc(me.rnc) : "—"}</dd>
                <dt>{t("facilityLicense")}</dt>
                <dd>{me.licenseNumber ?? "—"}</dd>
                <dt>{t("facilityRegistroMercantil").replace(/ \(.*\)$/, "")}</dt>
                <dd>{me.registroMercantil ?? "—"}</dd>
              </dl>
            )}
            {editingIds && (
              <form className="record-form" onSubmit={onSaveIds} aria-label={t("facilityIdsEdit")}>
                <label>
                  {t("facilityRnc")}
                  <input
                    required
                    inputMode="numeric"
                    maxLength={20}
                    value={ids.rnc}
                    onChange={(e) => setIds((p) => ({ ...p, rnc: e.target.value }))}
                  />
                  <span className="muted small">{t("facilityRncHint")}</span>
                </label>
                <label>
                  {t("facilityLicense")}
                  <input
                    required
                    maxLength={60}
                    value={ids.licenseNumber}
                    onChange={(e) => setIds((p) => ({ ...p, licenseNumber: e.target.value }))}
                  />
                </label>
                <label>
                  {t("facilityRegistroMercantil")}
                  <input
                    maxLength={40}
                    value={ids.registroMercantil}
                    onChange={(e) => setIds((p) => ({ ...p, registroMercantil: e.target.value }))}
                  />
                </label>
                <StatusMessage kind="empty">{t("facilityIdsWarning")}</StatusMessage>
                {idsError && <StatusMessage kind="error">{idsError}</StatusMessage>}
                <div className="record-actions">
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? t("loading") : t("facilityIdsSave")}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => setEditingIds(false)} disabled={busy}>
                    {t("entryCancel")}
                  </button>
                </div>
              </form>
            )}
          </section>

          {kind === "pharmacy" && token && <FacilityAlertsSection token={token} />}

          <section className="card" aria-labelledby="suscripcion">
            <h2 id="suscripcion" className="section-title">
              {t("facilitySubscription")}
            </h2>
            {FREE_MODE ? (
              <>
                <p data-testid="free-plan-notice">
                  <strong>{t("freePlanNotice")}</strong>
                </p>
                {/* Older API (before FREE_MODE): access still needs a plan there, and in
                    fake billing activating it is free — keep the button until it's deployed. */}
                {!billing.hasActivePlan && billing.freeMode !== true && billing.mode === "fake" && (
                  <button type="button" className="btn btn-primary" onClick={onActivate} disabled={busy}>
                    {busy ? t("loading") : t("freeActivateAccess")}
                  </button>
                )}
              </>
            ) : (
              <>
                <p>
                  <span className={`emr-status emr-status--${status}`}>{t(SUB_LABEL[status] ?? "subNone")}</span>{" "}
                  <span className="muted">
                    {t("subPrice").replace("{amount}", billing.planAmountDop.toLocaleString("en-US"))}
                  </span>
                </p>
                {billing.subscriptionRenewsAt && status === "active" && (
                  <p className="muted small">
                    {t(me.subscriptionCancelAtPeriodEnd ? "subEnds" : "subRenews").replace(
                      "{date}",
                      formatDate(billing.subscriptionRenewsAt, lang)
                    )}
                  </p>
                )}
                <p className="muted small">{t("perLocationNote")}</p>
                {!billing.hasActivePlan && (
                  <>
                    <StatusMessage kind="empty">{t("planRequiredForSearch")}</StatusMessage>
                    <button type="button" className="btn btn-primary" onClick={onActivate} disabled={busy}>
                      {busy ? t("loading") : t("activatePlan")}
                    </button>
                  </>
                )}
              </>
            )}
            {!billing.verified && <p className="muted small">{t("verificationRequiredForSearch")}</p>}
          </section>
        </>
      )}
    </div>
  );
}
