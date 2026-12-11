/**
 * "Te refirieron un paciente" — email to the receiving doctor. On purpose it has
 * NO clinical details and no patient data: only who referred, and a login link.
 */
import { escapeHtml, type MailMessage } from "./mail";

/** Public site URL. */
function siteUrl(): string {
  const frontend = process.env.FRONTEND_URL?.split(",")[0]?.trim() || "https://www.doctoresrd.com";
  return frontend.replace(/\/$/, "");
}

const REFERRAL_EMAIL_SUBJECT = "Te refirieron un paciente";

/** Email to the doctor receiving a referral. */
export function buildReferralEmail(input: { to: string; toName: string; fromName: string; toDoctorId: string }): MailMessage {
  const e = escapeHtml;
  const url = `${siteUrl()}/buscar-paciente?tab=referidos`;
  const text = [
    `Hola, ${input.toName}:`,
    "",
    `${input.fromName} te refirió un paciente en DoctoresRD.`,
    "Por privacidad, este correo no incluye datos del paciente. Inicia sesión para ver la referencia en Buscar pacientes → Pacientes referidos:",
    url,
    "",
    "DoctoresRD",
  ].join("\n");
  const html = `<div style="background:#f1f5f9;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#111827;line-height:1.5">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px;border-top:4px solid #2563eb">
<p style="margin:0 0 4px;font-weight:bold;color:#1d4ed8;font-size:18px">DoctoresRD</p>
<h1 style="font-size:20px;margin:12px 0">${e(REFERRAL_EMAIL_SUBJECT)}</h1>
<p>Hola, ${e(input.toName)}:</p>
<p><strong>${e(input.fromName)}</strong> te refirió un paciente en DoctoresRD.</p>
<p style="background:#eff6ff;border-left:4px solid #2563eb;padding:12px;margin:16px 0">Por privacidad, este correo no incluye datos del paciente. Inicia sesión para ver la referencia en <strong>Buscar pacientes → Pacientes referidos</strong>.</p>
<p><a href="${e(url)}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px">Ver referencia</a></p>
<p style="color:#6b7280;font-size:13px">DoctoresRD</p>
</div></div>`;
  return { to: input.to, subject: REFERRAL_EMAIL_SUBJECT, text, html, tag: "referral_received", doctorId: input.toDoctorId };
}
