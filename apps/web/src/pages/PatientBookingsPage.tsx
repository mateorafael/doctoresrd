/**
 * Patient's bookings.
 */
import { formatCedulaTyping } from "../utils/cedulaInput";
import { useCallback, useEffect, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import { emrApi, type PatientBookingView } from "../api/emr";
import { StatusMessage } from "../components/StatusMessage";
import { clearAccountSession, getAccountToken } from "../auth/accountSession";
import { useI18n } from "../i18n/context";
import { formatDrDateTime } from "../utils/drTime";

/** One list ("Próximas" or "Pasadas"); also rendered in tests. */
export function PatientBookingList({
  items,
  emptyText,
  busyId,
  onCancel,
}: {
  items: PatientBookingView[];
  emptyText: string;
  busyId?: string | null;
  onCancel?: (b: PatientBookingView) => void;
}) {
  const { t, lang } = useI18n();
  const [confirming, setConfirming] = useState<string | null>(null);
  if (items.length === 0) return <p className="muted">{emptyText}</p>;
  return (
    <ul className="patient-bookings">
      {items.map((b) => {
        const cancelled = b.status === "cancelled";
        return (
          <li key={b.id} className={cancelled ? "card patient-booking is-cancelled" : "card patient-booking"} data-testid="patient-booking">
            <p>
              <strong>{formatDrDateTime(b.start, lang, "long")}</strong> <span className="muted small">({t("drTimeShort")})</span>
            </p>
            <p>
              <Link to={`/doctors/${encodeURIComponent(b.doctorId)}`}>{b.doctorName}</Link>
              {b.specialty ? <span className="muted"> · {b.specialty}</span> : null}
            </p>
            {b.cedula ? (
              <p className="small" data-testid="patient-booking-cedula">
                {b.cedulaIsGuardian ? t("cedulaGuardian") : t("cedulaLabel")}: {formatCedulaTyping(b.cedula)}
              </p>
            ) : null}
            {(b.locationName || b.address) && (
              <p className="muted small">{[b.locationName, b.address].filter(Boolean).join(" — ")}</p>
            )}
            {b.locationPhone && (
              <p className="small">
                {t("phone")}: <a href={`tel:${b.locationPhone.replace(/[^0-9+]/g, "")}`}>{b.locationPhone}</a>
              </p>
            )}
            {cancelled && (
              <p className="small">
                <span className="badge badge-cancelled">
                  {b.cancelledBy === "patient" ? t("myBookingsCancelledByYou") : t("myBookingsCancelledByDoctor")}
                </span>
                {b.cancellationReason ? <span className="muted"> {b.cancellationReason}</span> : null}
              </p>
            )}
            {b.canCancel && onCancel && confirming !== b.id && (
              <button type="button" className="btn btn-secondary btn-small" onClick={() => setConfirming(b.id)}>
                {t("cancelBooking")}
              </button>
            )}
            {b.canCancel && onCancel && confirming === b.id && (
              <div className="cancel-booking-panel" role="group" aria-label={t("cancelBooking")}>
                <p className="small">{t("myBookingsCancelConfirm")}</p>
                <button
                  type="button"
                  className="btn btn-primary btn-small"
                  disabled={busyId === b.id}
                  onClick={() => {
                    setConfirming(null);
                    onCancel(b);
                  }}
                >
                  {t("myBookingsCancelYes")}
                </button>{" "}
                <button type="button" className="btn btn-secondary btn-small" onClick={() => setConfirming(null)}>
                  {t("myBookingsCancelNo")}
                </button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** /paciente/citas — "Mis citas": bookings made while logged in. */
export function PatientBookingsPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const token = getAccountToken("patient");
  const [data, setData] = useState<{ upcoming: PatientBookingView[]; past: PatientBookingView[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      setData(await emrApi.patientBookings(token));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        clearAccountSession();
        navigate("/login?tipo=paciente", { replace: true });
        return;
      }
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    }
  }, [token, navigate, t]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!token) return <Navigate to="/login?tipo=paciente" replace />;

  async function cancel(b: PatientBookingView) {
    if (!token) return;
    setBusyId(b.id);
    setError(null);
    setNotice(null);
    try {
      await emrApi.patientCancelBooking(token, b.id);
      setNotice(t("myBookingsCancelled"));
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="page emr-page">
      <div className="page-head">
        <h1>{t("myBookingsTitle")}</h1>
        <Link className="btn btn-secondary" to="/paciente">
          {t("myProfile")}
        </Link>
      </div>
      <p className="muted small">{t("myBookingsHelp")}</p>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {notice && <StatusMessage kind="success">{notice}</StatusMessage>}
      {!data && !error && <StatusMessage kind="loading">{t("loading")}</StatusMessage>}
      {data && (
        <>
          <section aria-labelledby="mb-upcoming">
            <h2 id="mb-upcoming" className="section-title">{t("myBookingsUpcoming")}</h2>
            <PatientBookingList items={data.upcoming} emptyText={t("myBookingsNoUpcoming")} busyId={busyId} onCancel={(b) => void cancel(b)} />
            <p>
              <Link to="/">{t("myBookingsFindDoctor")}</Link>
            </p>
          </section>
          <section aria-labelledby="mb-past">
            <h2 id="mb-past" className="section-title">{t("myBookingsPast")}</h2>
            <PatientBookingList items={data.past} emptyText={t("myBookingsNoPast")} />
          </section>
        </>
      )}
    </div>
  );
}
