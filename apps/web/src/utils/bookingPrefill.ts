/** Booking form prefill for a logged-in patient (QA I-11). Pure, for tests. */
export type BookingContact = { patientName: string; phone: string; email: string };

export function bookingPrefill(
  me: { name?: string | null; phone?: string | null; email?: string | null } | null | undefined
): BookingContact {
  const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  return { patientName: s(me?.name), phone: s(me?.phone), email: s(me?.email) };
}
