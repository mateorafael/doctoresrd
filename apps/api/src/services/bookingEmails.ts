/**
 * Patient-facing booking emails (Spanish). Times always in Dominican Republic
 * time zone, 12-hour clock.
 */
import { DR_TIME_ZONE, formatDrDate, formatDrTime } from "@doctoresrd/shared";
import { escapeHtml, type MailMessage } from "./mail";

export const APPOINTMENT_TIME_ZONE = DR_TIME_ZONE;

/** "martes, 22 de septiembre de 2026" (DR time zone, plain spaces). */
export function formatAppointmentDateEs(iso: string): string {
  return formatDrDate(iso, "es", "long");
}

/** "11:00 a. m." (DR time zone, 12-hour). */
export function formatAppointmentTimeEs(iso: string): string {
  return formatDrTime(iso, "es");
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
    `Hola, ${input.patientName}:`,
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
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px;border-top:4px solid #2563eb">
<h1 style="font-size:20px;margin:0 0 16px">Tu cita fue cancelada</h1>
<p>Hola, ${e(input.patientName)}:</p>
<p>${e(input.doctorName)} canceló tu cita en DoctoresRD.</p>
<table style="border-collapse:collapse;margin:12px 0">
${row("Médico", input.doctorName)}
${row("Fecha", date)}
${row("Hora", `${time} (hora de República Dominicana)`)}
${input.location ? row("Lugar", input.location) : ""}
</table>
${reason ? `<p style="background:#eff6ff;border-left:4px solid #2563eb;padding:12px;margin:16px 0"><strong>Mensaje del médico:</strong><br>${e(reason).replace(/\n/g, "<br>")}</p>` : ""}
<p><a href="${e(bookUrl)}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px">Reservar otro horario</a></p>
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

/* ------------------------------------------------------------------ */
/* New booking: confirmation to the patient + notice to the doctor     */
/* ------------------------------------------------------------------ */

export type BookingCreatedEmailInput = {
  patientName: string;
  doctorName: string;
  start: string;
  /** Consultorio name. */
  locationName?: string;
  /** "Dirección, ciudad". */
  address?: string;
  /** Consultorio phone (patient email). */
  locationPhone?: string;
  /** Public doctor profile. */
  profileUrl?: string;
};

function emailShell(title: string, intro: string[], rows: Array<[string, string]>, outro: string[], cta?: { label: string; url: string }): string {
  const e = escapeHtml;
  const row = ([label, value]: [string, string]) =>
    `<tr><td style="padding:4px 12px 4px 0;color:#6b7280">${e(label)}</td><td style="padding:4px 0"><strong>${e(value)}</strong></td></tr>`;
  return `<!doctype html>
<html lang="es"><body style="margin:0;padding:24px;background:#f9fafb;font-family:Arial,Helvetica,sans-serif;color:#111827">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px;border-top:4px solid #2563eb">
<h1 style="font-size:20px;margin:0 0 16px">${e(title)}</h1>
${intro.map((p) => `<p>${e(p)}</p>`).join("\n")}
<table style="border-collapse:collapse;margin:12px 0">
${rows.map(row).join("\n")}
</table>
${outro.map((p) => `<p style="color:#374151">${e(p)}</p>`).join("\n")}
${cta ? `<p><a href="${e(cta.url)}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px">${e(cta.label)}</a></p>` : ""}
<p style="color:#6b7280;font-size:13px">DoctoresRD</p>
</div></body></html>`;
}

/** Confirmation to the patient (only when they gave an email). */
export function buildBookingConfirmationEmail(input: BookingCreatedEmailInput & { to: string }): MailMessage {
  const date = formatAppointmentDateEs(input.start);
  const time = `${formatAppointmentTimeEs(input.start)} (hora de República Dominicana)`;
  const rows: Array<[string, string]> = [
    ["Médico", input.doctorName],
    ["Fecha", date],
    ["Hora", time],
    ...(input.locationName ? ([["Consultorio", input.locationName]] as Array<[string, string]>) : []),
    ...(input.address ? ([["Dirección", input.address]] as Array<[string, string]>) : []),
    ...(input.locationPhone ? ([["Teléfono del consultorio", input.locationPhone]] as Array<[string, string]>) : []),
  ];
  const intro = [`Hola, ${input.patientName}:`, `Tu cita con ${input.doctorName} quedó reservada en DoctoresRD.`];
  const outro = [
    "Llega unos minutos antes. Si no puedes asistir, avisa al consultorio para liberar el horario.",
  ];
  return {
    to: input.to,
    subject: `Cita confirmada con ${input.doctorName} — ${date}, ${formatAppointmentTimeEs(input.start)}`,
    text: [
      ...intro,
      "",
      ...rows.map(([k, v]) => `${k}: ${v}`),
      "",
      ...outro,
      ...(input.profileUrl ? ["", `Perfil del médico: ${input.profileUrl}`] : []),
      "",
      "DoctoresRD",
    ].join("\n"),
    html: emailShell("Tu cita está confirmada", intro, rows, outro, input.profileUrl ? { label: "Ver perfil del médico", url: input.profileUrl } : undefined),
    tag: "booking_confirmed",
  };
}

/** Notice to the doctor: a new appointment was booked. Includes the patient's contact data (the doctor needs it). */
export function buildDoctorNewBookingEmail(
  input: BookingCreatedEmailInput & { to: string; patientPhone?: string; patientEmail?: string; dashboardUrl: string }
): MailMessage {
  const date = formatAppointmentDateEs(input.start);
  const time = `${formatAppointmentTimeEs(input.start)} (hora de República Dominicana)`;
  const rows: Array<[string, string]> = [
    ["Paciente", input.patientName],
    ...(input.patientPhone ? ([["Teléfono", input.patientPhone]] as Array<[string, string]>) : []),
    ...(input.patientEmail ? ([["Correo", input.patientEmail]] as Array<[string, string]>) : []),
    ["Fecha", date],
    ["Hora", time],
    ...(input.locationName ? ([["Consultorio", input.locationName]] as Array<[string, string]>) : []),
    ...(input.address ? ([["Dirección", input.address]] as Array<[string, string]>) : []),
  ];
  const intro = [`Hola, ${input.doctorName}:`, "Tienes una nueva cita reservada en DoctoresRD."];
  const outro = ["Puedes ver o cancelar la cita en tu portal médico."];
  return {
    to: input.to,
    subject: `Nueva cita: ${input.patientName} — ${date}, ${formatAppointmentTimeEs(input.start)}`,
    text: [...intro, "", ...rows.map(([k, v]) => `${k}: ${v}`), "", ...outro, input.dashboardUrl, "", "DoctoresRD"].join("\n"),
    html: emailShell("Nueva cita", intro, rows, outro, { label: "Ver mis citas", url: input.dashboardUrl }),
    tag: "booking_new_doctor",
  };
}
