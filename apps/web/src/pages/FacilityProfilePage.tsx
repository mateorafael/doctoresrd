import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { emrApi, fileToBase64, type FacilityMe } from "../api/emr";
import { StatusMessage } from "../components/StatusMessage";
import { clearAccountSession, getAccountToken, profilePathFor } from "../auth/accountSession";
import { useI18n } from "../i18n/context";
import type { DictKey } from "../i18n/dict";
import { formatDate } from "../utils/formatTime";
import type { FacilityKind } from "../utils/emr";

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

  function logout() {
    clearAccountSession();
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
              {me.photoUrl ? <img src={me.photoUrl} alt="" /> : <span aria-hidden>{kind === "pharmacy" ? "💊" : "🧪"}</span>}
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
              {me.rnc && (
                <>
                  <dt>RNC</dt>
                  <dd>{me.rnc}</dd>
                </>
              )}
              <dt>{t("facilityLicense").replace(/ \(.*\)$/, "")}</dt>
              <dd>
                {me.licenseNumber ?? "—"} · {t(VERIFICATION_LABEL[me.verificationStatus] ?? "licenseVerificationNone")}
              </dd>
            </dl>
          </section>

          <section className="card" aria-labelledby="suscripcion">
            <h2 id="suscripcion" className="section-title">
              {t("facilitySubscription")}
            </h2>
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
            {!billing.canLookupPatients && (
              <>
                <StatusMessage kind="empty">{t("planRequiredForSearch")}</StatusMessage>
                <button type="button" className="btn btn-primary" onClick={onActivate} disabled={busy}>
                  {busy ? t("loading") : t("activatePlan")}
                </button>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
