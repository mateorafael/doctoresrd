/**
 * Emails to doctors about their exequátur verification (Spanish), like the
 * pharmacy / laboratory ones. Sent through Resend; when mail isn't configured
 * sendMail() records `mail.skipped_unconfigured` and nothing breaks.
 */
import { formatDrDate } from "@doctoresrd/shared";
import { escapeHtml, type MailMessage } from "./mail";

function siteUrl(): string {
  const frontend = process.env.FRONTEND_URL?.split(",")[0]?.trim() || "https://www.doctoresrd.com";
  return frontend.replace(/\/$/, "");
}

function html(paragraphs: string[], cta: { label: string; url: string }): string {
  const e = escapeHtml;
  return [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#111827;line-height:1.5">',
    ...paragraphs.map((p) => `<p>${e(p)}</p>`),
    `<p><a href="${e(cta.url)}" style="display:inline-block;background:#ea580c;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">${e(cta.label)}</a></p>`,
    '<p style="color:#6b7280">DoctoresRD</p>',
    "</div>",
  ].join("");
}

export function buildDoctorVerificationEmail(input: {
  to: string;
  name: string;
  action: "approve" | "reject";
  exequaturNumber?: string | null;
  /** Rejection reason (shown to the doctor). */
  note?: string | null;
  /** Approval: valid until (ISO). */
  licenseVerifiedUntil?: string | null;
}): MailMessage {
  const url = `${siteUrl()}/doctor`;
  const exq = input.exequaturNumber ? ` (exequátur ${input.exequaturNumber})` : "";
  if (input.action === "approve") {
    const until = input.licenseVerifiedUntil ? formatDrDate(input.licenseVerifiedUntil, "es", "long") : null;
    const lines = [
      `Hola, ${input.name}:`,
      `Verificamos tu exequátur${exq}. Tu perfil ya muestra el sello de médico verificado en DoctoresRD.`,
      ...(until ? [`La verificación vence el ${until}.`] : []),
    ];
    return {
      to: input.to,
      subject: "Tu exequátur fue verificado en DoctoresRD",
      text: [...lines, "", `Entrar: ${url}`, "", "DoctoresRD"].join("\n"),
      html: html(lines, { label: "Entrar a DoctoresRD", url }),
      tag: "doctor_verified",
    };
  }
  const reason = input.note?.trim() || "—";
  const lines = [
    `Hola, ${input.name}:`,
    `No pudimos verificar tu exequátur${exq} en DoctoresRD.`,
    `Motivo: ${reason}`,
    "Revisa tus datos en tu área de doctor (número de exequátur y nombre tal como aparecen en el registro) y vuelve a enviarlos para revisión.",
  ];
  return {
    to: input.to,
    subject: "No pudimos verificar tu exequátur en DoctoresRD",
    text: [...lines, "", `Área de doctor: ${url}`, "", "DoctoresRD"].join("\n"),
    html: html(lines, { label: "Ir a mi área de doctor", url }),
    tag: "doctor_rejected",
  };
}
