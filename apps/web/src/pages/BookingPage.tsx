import { Navigate, useParams, useSearchParams } from "react-router-dom";

/** Legacy /doctors/:id/book: booking now happens inline on the profile (#reservar). */
export function bookingRedirectTarget(id: string, slot: string | null): string {
  const q = slot ? `?slot=${encodeURIComponent(slot)}` : "";
  return `/doctors/${encodeURIComponent(id)}${q}#reservar`;
}

export function BookingPage() {
  const { id = "" } = useParams();
  const [searchParams] = useSearchParams();
  return <Navigate to={bookingRedirectTarget(id, searchParams.get("slot"))} replace />;
}
