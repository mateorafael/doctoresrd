/**
 * Table of bookings for doctors and patients.
 */
import { Fragment } from "react";
import { formatCedulaTyping } from "../utils/cedulaInput";
import { useI18n } from "../i18n/context";
import type { Booking } from "../types";
import { bookingStatusKey, fillTemplate, isBookingCancellable } from "../utils/bookingCancel";
import { partitionBookings } from "../utils/drTime";
import { formatDateTime } from "../utils/formatTime";

type BookingsTableProps = {
  bookings: Booking[];
  cancelTargetId?: string | null;
  cancelReason?: string;
  cancelBusy?: boolean;
  onOpenCancel?: (bookingId: string) => void;
  onCloseCancel?: () => void;
  onCancelReasonChange?: (value: string) => void;
  onConfirmCancel?: (booking: Booking) => void;
  /** Inline calendar: open this booking in the calendar panel. */
  onOpenInCalendar?: (booking: Booking) => void;
  /** Injected for tests; defaults to the current time. */
  now?: Date;
};

/** No-op default handler. */
const noop = () => {};

/**
 * "Mis reservas": upcoming appointments first under "Próximas" (soonest
 * first), then past and cancelled ones under "Pasadas" (most recent first).
 * Times are Dominican time (see utils/drTime). The same markup is a table on
 * desktop and a list of cards on phones (`data-table--cards`).
 */
export function BookingsTable({
  bookings,
  cancelTargetId = null,
  cancelReason = "",
  cancelBusy = false,
  onOpenCancel = noop,
  onCloseCancel = noop,
  onCancelReasonChange = noop,
  onConfirmCancel = noop,
  onOpenInCalendar,
  now,
}: BookingsTableProps) {
  const { t, lang } = useI18n();
  const at = now ?? new Date();
  const { upcoming, past } = partitionBookings(bookings, at);

  const groups = [
    { id: "upcoming", title: t("bookingsUpcoming"), empty: t("bookingsUpcomingEmpty"), list: upcoming },
    { id: "past", title: t("bookingsPast"), empty: null, list: past },
  ].filter((g) => g.list.length > 0 || g.empty);

  function renderRow(b: Booking) {
    const isCancelled = b.status === "cancelled";
    const statusKey = bookingStatusKey(b.status);
    const cancellable = isBookingCancellable(b, at);
    const confirming = cancelTargetId === b.id;
    return (
      <Fragment key={b.id}>
        <tr
          className={isCancelled ? "booking-row booking-row-cancelled" : "booking-row"}
          data-booking-id={b.id}
        >
          <td data-label={t("when")}>{formatDateTime(b.start, lang)}</td>
          <td data-label={t("patient")}>
            <div>
              {b.patientName}
              {b.cedula ? (
                <>
                  <br />
                  <span className="small" data-testid="booking-cedula">
                    {b.cedulaIsGuardian ? "Cédula tutor" : "Cédula"}: {formatCedulaTyping(b.cedula)}
                  </span>
                </>
              ) : null}
              <br />
              <span className="muted small">{b.phone}</span>
              <br />
              <span className="muted small">{b.email}</span>
            </div>
          </td>
          <td data-label={t("status")}>
            <div>
              <span className={`badge ${isCancelled ? "badge-cancelled" : "badge-booking"}`}>
                {statusKey ? t(statusKey) : b.status}
              </span>
              {isCancelled && b.cancelledBy === "patient" ? (
                <div className="muted small" data-testid="cancelled-by-patient">{t("cancelledByPatient")}</div>
              ) : null}
              {isCancelled && b.cancellationReason ? (
                <div className="muted small">
                  {t("cancellationReasonPrefix")} {b.cancellationReason}
                </div>
              ) : null}
            </div>
          </td>
          <td className={(cancellable || (onOpenInCalendar && !isCancelled)) && !confirming ? "td-actions" : "td-actions td-empty"}>
            {onOpenInCalendar && !isCancelled && !confirming ? (
              <button
                type="button"
                className="btn btn-secondary"
                data-testid="open-in-calendar"
                onClick={() => onOpenInCalendar(b)}
              >
                {t("openInCalendar")}
              </button>
            ) : null}
            {cancellable && !confirming ? (
              <button
                type="button"
                className="btn btn-danger"
                disabled={cancelBusy}
                onClick={() => onOpenCancel(b.id)}
              >
                {t("cancelBooking")}
              </button>
            ) : null}
          </td>
        </tr>
        {confirming && (
          <tr className="booking-cancel-row">
            <td colSpan={4}>
              <div className="cancel-booking-panel" role="group" aria-label={t("cancelBooking")}>
                <p>
                  <strong>
                    {fillTemplate(t("cancelBookingConfirmTitle"), { name: b.patientName })}
                  </strong>
                </p>
                <p className="muted small">
                  {formatDateTime(b.start, lang)} ·{" "}
                  {fillTemplate(t("cancelBookingConfirmHint"), { email: b.email })}
                </p>
                <label>
                  {t("cancelReasonLabel")}
                  <textarea
                    value={cancelReason}
                    maxLength={1000}
                    placeholder={t("cancelReasonPlaceholder")}
                    onChange={(e) => onCancelReasonChange(e.target.value)}
                    disabled={cancelBusy}
                  />
                </label>
                <div className="cancel-booking-actions">
                  <button
                    type="button"
                    className="btn btn-danger-solid"
                    disabled={cancelBusy}
                    onClick={() => onConfirmCancel(b)}
                  >
                    {cancelBusy ? t("cancellingBooking") : t("confirmCancelBooking")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={cancelBusy}
                    onClick={onCloseCancel}
                  >
                    {t("keepBooking")}
                  </button>
                </div>
              </div>
            </td>
          </tr>
        )}
      </Fragment>
    );
  }

  return (
    <div className="table-wrap">
      <table className="data-table data-table--cards bookings-table">
        <thead>
          <tr>
            <th>{t("when")}</th>
            <th>{t("patient")}</th>
            <th>{t("status")}</th>
            <th>{t("actions")}</th>
          </tr>
        </thead>
        {groups.map((g) => (
          <tbody key={g.id} className={`booking-group booking-group--${g.id}`}>
            <tr className="booking-group-row">
              <th colSpan={4} scope="colgroup">
                <h3 className="booking-group-title">
                  {g.title} <span className="booking-group-count">({g.list.length})</span>
                </h3>
              </th>
            </tr>
            {g.list.length === 0 && g.empty ? (
              <tr className="booking-group-empty">
                <td colSpan={4} className="muted small">
                  {g.empty}
                </td>
              </tr>
            ) : null}
            {g.list.map(renderRow)}
          </tbody>
        ))}
      </table>
    </div>
  );
}
