/** Email to the doctor when a patient cancels from "Mis citas" (Spanish, DR time). */
import { formatDrDate, formatDrTime } from "@doctoresrd/shared";
import { escapeHtml, type MailMessage } from "./mail";

/** Email to the doctor when a patient cancels. */
export function buildPatientCancelledEmail(input: {
  to: string;
  doctorName: string;
  patientName: string;
  start: string;
  location?: string;
  dashboardUrl: string;
}): MailMessage {
  const date = formatDrDate(input.start, "es", "long");
  const time = `${formatDrTime(input.start, "es")} (hora de República Dominicana)`;
  const lines = [
    `Hola, ${input.doctorName}:`,
    `${input.patientName} canceló su cita en DoctoresRD. El horario quedó libre de nuevo.`,
    "",
    `Fecha: ${date}`,
    `Hora: ${time}`,
    ...(input.location ? [`Lugar: ${input.location}`] : []),
  ];
  const e = escapeHtml;
  return {
    to: input.to,
    subject: `Cita cancelada por el paciente: ${input.patientName} — ${date}`,
    text: [...lines, "", `Tus citas: ${input.dashboardUrl}`, "", "DoctoresRD"].join("\n"),
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#111827;line-height:1.5">${lines
      .filter(Boolean)
      .map((l) => `<p>${e(l)}</p>`)
      .join("")}<p><a href="${e(input.dashboardUrl)}">Ver mis citas</a></p><p style="color:#6b7280">DoctoresRD</p></div>`,
    tag: "booking_cancelled_by_patient",
  };
}
