/**
 * EMR phase 4 — alerts for a pharmacy / lab account. Today the only kind is
 * "prescription_voided": a doctor corrected a receta this pharmacy had already
 * dispensed, so the pharmacy should contact the patient. Shows only the
 * patient's name + masked cédula; "Ya contacté al paciente" marks it handled
 * (logged by the API).
 */
import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../api/client";
import { emrApi } from "../api/emr";
import { useI18n } from "../i18n/context";
import { formatDateTime } from "../utils/formatTime";
import type { FacilityAlert } from "../utils/emr";
import { StatusMessage } from "./StatusMessage";
import { Icon } from "./Icon";

type ListProps = {
  alerts: FacilityAlert[];
  busyId?: string | null;
  onMarkRead?: (alert: FacilityAlert) => void;
};

/** Presentational list (exported for tests). */
export function FacilityAlertList({ alerts, busyId = null, onMarkRead }: ListProps) {
  const { t, lang } = useI18n();
  if (alerts.length === 0) return <p className="muted">{t("facilityAlertsEmpty")}</p>;
  return (
    <ul className="facility-alerts">
      {alerts.map((a) => (
        <li
          key={a.id}
          className={`facility-alert${a.readAt ? " facility-alert--read" : ""}`}
          data-alert-id={a.id}
          data-testid="facility-alert"
        >
          <p>
            <strong><Icon name="alert" /> {t("facilityAlertVoided").replace("{doctor}", a.doctorName)}</strong>
          </p>
          <p>{t("facilityAlertPatient").replace("{name}", a.patientName).replace("{cedula}", a.patientCedulaMasked)}</p>
          <p>
            {t("facilityAlertWhat")
              .replace("{original}", a.originalTitle)
              .replace("{correction}", a.correctionTitle)
              .replace("{date}", a.dispensedAt ? formatDateTime(a.dispensedAt, lang) : "—")}
          </p>
          <p className="muted small">
            <time dateTime={a.createdAt}>{formatDateTime(a.createdAt, lang)}</time>
          </p>
          {a.readAt ? (
            <p className="muted small">{t("facilityAlertRead").replace("{date}", formatDateTime(a.readAt, lang))}</p>
          ) : (
            onMarkRead && (
              <button
                type="button"
                className="btn btn-primary btn-small"
                disabled={busyId === a.id}
                onClick={() => onMarkRead(a)}
              >
                {busyId === a.id ? t("loading") : t("facilityAlertMarkRead")}
              </button>
            )
          )}
        </li>
      ))}
    </ul>
  );
}

/** Loads and shows the logged-in facility's alerts. */
export function FacilityAlertsSection({ token }: { token: string }) {
  const { t } = useI18n();
  const [alerts, setAlerts] = useState<FacilityAlert[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setAlerts(await emrApi.facilityAlerts(token));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    }
  }, [token, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function markRead(a: FacilityAlert) {
    setBusyId(a.id);
    setError(null);
    try {
      const updated = await emrApi.markFacilityAlertRead(token, a.id);
      setAlerts((prev) => (prev ? prev.map((x) => (x.id === updated.id ? updated : x)) : prev));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("errorGeneric"));
    } finally {
      setBusyId(null);
    }
  }

  const unread = alerts?.filter((a) => !a.readAt).length ?? 0;
  return (
    <section className="card" aria-labelledby="alertas" data-testid="facility-alerts">
      <h2 id="alertas" className="section-title">
        {t("facilityAlertsTitle")}
        {unread > 0 && (
          <>
            {" "}
            <span className="emr-status emr-status--expired">{t("facilityAlertsUnread").replace("{n}", String(unread))}</span>
          </>
        )}
      </h2>
      {error && <StatusMessage kind="error">{error}</StatusMessage>}
      {alerts === null ? (
        !error && <p className="muted">{t("loading")}</p>
      ) : (
        <FacilityAlertList alerts={alerts} busyId={busyId} onMarkRead={(a) => void markRead(a)} />
      )}
    </section>
  );
}
