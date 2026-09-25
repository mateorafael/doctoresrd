/**
 * Patient-facing booking emails (Spanish). Times always in Dominican Republic
 * time zone, 12-hour clock.
 */
import { escapeHtml, type MailMessage } from "./mail";

export const APPOINTMENT_TIME_ZONE = "America/Santo_Domingo";

/** "martes, 22 de septiembre de 2026" (DR time zone). */
export function formatAppointmentDateEs(iso: string): string {
  return plainSpaces(
    new Intl.DateTimeFormat("es-DO", {
      timeZone: APPOINTMENT_TIME_ZONE,
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(new Date(iso))
  );
}

/** ICU emits NBSP / narrow NBSP; use plain spaces for email clients. */
function plainSpaces(s: string): string {
  return s.replace(/[\u00a0\u202f]/g, " ");
}

/** "11:00 a. m." (DR time zone, 12-hour). */
export function formatAppointmentTimeEs(iso: string): string {
  return plainSpaces(
    new Intl.DateTimeFormat("es-DO", {
      timeZone: APPOINTMENT_TIME_ZONE,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(new Date(iso))
  );
}

export type CancellationEmailInput = {
  to: string;
  patientName: string;
  doctorName: string;
  start: string;
  /** "Consultorio, dirección, ciudad" — omitted when unknown. */
  location?: string;
  /** Optional message from the doctor. */
  reason?: string;
  /** Link for the patient to book again (public doctor profile). */
  rebookUrl?: string;
};

export function buildCancellationEmail(input: CancellationEmailInput): MailMessage {
  const date = formatAppointmentDateEs(input.start);
  const time = formatAppointmentTimeEs(input.start);
  const reason = input.reason?.trim();
  const subject = `Tu cita con ${input.doctorName} fue cancelada`;

  const lines = [
    `Hola ${input.patientName}:`,
    "",
    `${input.doctorName} canceló tu cita en DoctoresRD.`,
    "",
    `Médico: ${input.doctorName}`,
    `Fecha: ${date}`,
    `Hora: ${time} (hora de República Dominicana)`,
    ...(input.location ? [`Lugar: ${input.location}`] : []),
    ...(reason ? ["", `Mensaje del médico: ${reason}`] : []),
    "",
    input.rebookUrl
      ? `Puedes reservar un nuevo horario aquí: ${input.rebookUrl}`
      : "Puedes reservar un nuevo horario en https://www.doctoresrd.com",
    "",
    "Disculpa las molestias.",
    "DoctoresRD",
  ];

  const e = escapeHtml;
  const row = (label: string, value: string) =>
    `<tr><td style="padding:4px 12px 4px 0;color:#6b7280">${e(label)}</td><td style="padding:4px 0"><strong>${e(value)}</strong></td></tr>`;
  const bookUrl = input.rebookUrl ?? "https://www.doctoresrd.com";
  const html = `<!doctype html>
<html lang="es"><body style="margin:0;padding:24px;background:#f9fafb;font-family:Arial,Helvetica,sans-serif;color:#111827">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px;border-top:4px solid #f97316">
<h1 style="font-size:20px;margin:0 0 16px">Tu cita fue cancelada</h1>
<p>Hola ${e(input.patientName)}:</p>
<p>${e(input.doctorName)} canceló tu cita en DoctoresRD.</p>
<table style="border-collapse:collapse;margin:12px 0">
${row("Médico", input.doctorName)}
${row("Fecha", date)}
${row("Hora", `${time} (hora de República Dominicana)`)}
${input.location ? row("Lugar", input.location) : ""}
</table>
${reason ? `<p style="background:#fff7ed;border-left:4px solid #f97316;padding:12px;margin:16px 0"><strong>Mensaje del médico:</strong><br>${e(reason).replace(/\n/g, "<br>")}</p>` : ""}
<p><a href="${e(bookUrl)}" style="display:inline-block;background:#f97316;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px">Reservar otro horario</a></p>
<p style="color:#6b7280;font-size:13px">Disculpa las molestias.<br>DoctoresRD</p>
</div></body></html>`;

  return {
    to: input.to,
    subject,
    text: lines.join("\n"),
    html,
    tag: "booking_cancelled",
  };
}
