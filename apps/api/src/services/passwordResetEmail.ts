/**
 * Admin-issued password reset: when mail is configured the link goes straight to the
 * account's email (Spanish, 1 h, single use). Without mail, or if sending fails, the
 * admin gets the link back to share by hand (resetUrl fallback).
 */
import { escapeHtml, isMailConfigured, sendMail, type MailMessage } from "./mail";
import { maskEmail } from "../observability/redact";

/** Password reset email. */
export function buildPasswordResetEmail(input: { to: string; name?: string | null; resetUrl: string; doctorId?: string }): MailMessage {
  const hello = input.name?.trim() ? `Hola, ${input.name.trim()}:` : "Hola:";
  const lines = [
    hello,
    "Recibimos una solicitud para restablecer la contraseña de tu cuenta de DoctoresRD.",
    "Usa este enlace para elegir una contraseña nueva. Funciona una sola vez y vence en 1 hora:",
  ];
  const tail = "Si no pediste este cambio, ignora este correo: tu contraseña actual sigue funcionando.";
  const e = escapeHtml;
  return {
    to: input.to,
    subject: "Restablece tu contraseña de DoctoresRD",
    text: [...lines, input.resetUrl, "", tail, "", "DoctoresRD"].join("\n"),
    html: [
      '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#111827;line-height:1.5">',
      ...lines.map((l) => `<p>${e(l)}</p>`),
      `<p><a href="${e(input.resetUrl)}" style="display:inline-block;background:#1d4ed8;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Restablecer contraseña</a></p>`,
      `<p style="color:#6b7280;font-size:13px">${e(tail)}</p>`,
      '<p style="color:#6b7280">DoctoresRD</p>',
      "</div>",
    ].join(""),
    tag: "password_reset",
    ...(input.doctorId ? { doctorId: input.doctorId } : {}),
  };
}

/** How an admin-triggered reset was delivered. */
export type AdminResetDelivery =
  | { emailed: true; emailTo: string; expiresAt: string }
  | { emailed: false; reason: "not_configured" | "send_failed" | "invalid_recipient"; resetUrl: string; expiresAt: string };

/** Email the link when possible; otherwise hand it back to the admin. */
export async function deliverAdminPasswordReset(input: {
  to: string | null | undefined;
  name?: string | null;
  resetUrl: string;
  expiresAt: string;
  doctorId?: string;
}): Promise<AdminResetDelivery> {
  if (!isMailConfigured()) return { emailed: false, reason: "not_configured", resetUrl: input.resetUrl, expiresAt: input.expiresAt };
  if (!input.to) return { emailed: false, reason: "invalid_recipient", resetUrl: input.resetUrl, expiresAt: input.expiresAt };
  const result = await sendMail(buildPasswordResetEmail({ to: input.to, name: input.name, resetUrl: input.resetUrl, doctorId: input.doctorId }));
  if (result.sent) return { emailed: true, emailTo: maskEmail(input.to), expiresAt: input.expiresAt };
  return { emailed: false, reason: result.reason === "not_configured" ? "not_configured" : result.reason, resetUrl: input.resetUrl, expiresAt: input.expiresAt };
}
