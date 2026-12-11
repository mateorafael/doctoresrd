/**
 * After a new booking: confirmation email to the patient (when they gave an
 * email) and a notice to the doctor. Fire-and-forget; never throws, never
 * blocks or fails the booking.
 */
import type { Booking } from "@doctoresrd/shared";
import { getDoctor } from "../data/fake";
import { doctorCredentials } from "../data/authStore";
import { getPrimaryFrontendUrl } from "../config/origins";
import { buildBookingConfirmationEmail, buildDoctorNewBookingEmail } from "./bookingEmails";
import { sendMail, type MailResult } from "./mail";
import { moduleLogger } from "../observability/logger";

const log = moduleLogger("booking-emails");

type BookingCreatedNotice = { patient: MailResult | null; doctor: MailResult | null };

/** Emails the doctor and patient about a new booking. */
export async function notifyBookingCreated(booking: Booking): Promise<BookingCreatedNotice> {
  try {
    const doc = getDoctor(booking.doctorId);
    const frontend = getPrimaryFrontendUrl().replace(/\/$/, "");
    const loc = doc?.locations.find((l) => l.id === booking.locationId);
    const address = loc ? [loc.address, loc.city].filter(Boolean).join(", ") || undefined : undefined;
    const doctorName = doc?.name ?? "Tu médico";
    const base = {
      patientName: booking.patientName?.trim() || "Paciente",
      doctorName,
      start: booking.start,
      locationName: loc?.name || undefined,
      address,
    };
    const patientEmail = booking.email?.trim() || "";
    const doctorEmail = doctorCredentials.find((c) => c.doctorId === booking.doctorId)?.email ?? doc?.email ?? "";
    const [patient, doctor] = await Promise.all([
      patientEmail
        ? sendMail({
            doctorId: booking.doctorId,
            ...buildBookingConfirmationEmail({
              ...base,
              to: patientEmail,
              locationPhone: loc?.phone || undefined,
              profileUrl: `${frontend}/doctors/${encodeURIComponent(booking.doctorId)}`,
            }),
          }).catch((): MailResult => ({ sent: false, reason: "send_failed" }))
        : Promise.resolve(null),
      doctorEmail
        ? sendMail({
            doctorId: booking.doctorId,
            ...buildDoctorNewBookingEmail({
              ...base,
              doctorName: doc?.name ?? "Doctor",
              to: doctorEmail,
              patientPhone: booking.phone?.trim() || undefined,
              patientEmail: patientEmail || undefined,
              dashboardUrl: `${frontend}/doctor`,
            }),
          }).catch((): MailResult => ({ sent: false, reason: "send_failed" }))
        : Promise.resolve(null),
    ]);
    return { patient, doctor };
  } catch (err) {
    log.warn({ err: { message: (err as Error)?.message } }, "booking emails failed");
    return { patient: null, doctor: null };
  }
}
