/**
 * Redirects the old agenda URL to the doctor's profile agenda.
 */
import { Navigate, useLocation, useParams } from "react-router-dom";

/**
 * Old / guessed calendar URLs (/doctor/agenda, /doctor/calendario, /agenda …) all land
 * on the one calendar in the doctor dashboard. Query params survive, and
 * /doctor/agenda/<bookingId> becomes ?cita=<bookingId> so the appointment opens.
 */
export function agendaRedirectTarget(search: string, bookingId?: string): string {
  const params = new URLSearchParams(search);
  if (bookingId && !params.get("cita")) params.set("cita", bookingId);
  const q = params.toString();
  return `/doctor${q ? `?${q}` : ""}#doctor-schedule`;
}

/** Redirect component. */
export function AgendaRedirect() {
  const { search } = useLocation();
  const { bookingId } = useParams();
  return <Navigate to={agendaRedirectTarget(search, bookingId)} replace />;
}
