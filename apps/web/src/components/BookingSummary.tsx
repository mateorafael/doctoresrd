/**
 * Booking summary and confirmation.
 */
import { Link } from "react-router-dom";
import { useI18n } from "../i18n/context";
import type { Booking } from "../types";
import { StatusMessage } from "./StatusMessage";
import { formatDateTime, formatTime } from "../utils/formatTime";

/**
 * Patient booking flow: the "Cuándo" line shown after picking a slot (form
 * header) and the confirmation card. Always Dominican time (utils/drTime),
 * so the 2:30 p. m. cell reads "2:30 p. m." here too, whatever the browser's
 * zone (stored as 18:30Z).
 */
export function BookingWhenLine({ start }: { start: string }) {
  const { t, lang } = useI18n();
  return (
    <p className="muted booking-when">
      {t("when")}: {formatDateTime(start, lang)}
    </p>
  );
}

type BookingConfirmationProps = {
  doctorId: string;
  doctorName: string;
  booking: Pick<Booking, "id" | "start" | "end" | "patientName">;
  onBookAnother: () => void;
};

/** Confirmation shown after booking. */
export function BookingConfirmation({
  doctorId,
  doctorName,
  booking,
  onBookAnother,
}: BookingConfirmationProps) {
  const { t, lang } = useI18n();
  return (
    <div className="card success-card">
      <StatusMessage kind="success">{t("bookingSuccess")}</StatusMessage>
      <p>
        <strong>{doctorName}</strong>
      </p>
      <p>
        {t("bookingId")}: <code>{booking.id}</code>
      </p>
      <p className="booking-confirm-when">
        {t("when")}: {formatDateTime(booking.start, lang)} – {formatTime(booking.end, lang)}
      </p>
      <p>
        {t("patient")}: {booking.patientName}
      </p>
      <div className="filter-actions success-actions">
        <Link to={`/doctors/${doctorId}`} className="btn btn-secondary">
          {t("profile")}
        </Link>
        <button type="button" className="btn btn-primary" onClick={onBookAnother}>
          {t("bookAnother")}
        </button>
        <Link to={`/doctors/${doctorId}`} className="btn btn-secondary">
          {t("leaveReview")}
        </Link>
      </div>
    </div>
  );
}
