/**
 * Emails to doctors about their exequátur verification (Spanish), like the
 * pharmacy / laboratory ones. Sent through Resend; when mail isn't configured
 * sendMail() records `mail.skipped_unconfigured` and nothing breaks.
 */
import { formatDrDate } from "@doctoresrd/shared";
import { escapeHtml, type MailMessage } from "./mail";

/** Public site URL. */
function siteUrl(): string {
  const frontend = process.env.FRONTEND_URL?.split(",")[0]?.trim() || "https://www.doctoresrd.com";
  return frontend.replace(/\/$/, "");
}

/** Email HTML from paragraphs and a button. */
function html(paragraphs: string[], cta: { label: string; url: string }): string {
  const e = escapeHtml;
  return [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#111827;line-height:1.5">',
    ...paragraphs.map((p) => `<p>${e(p)}</p>`),
    `<p><a href="${e(cta.url)}" style="display:inline-block;background:#1d4ed8;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">${e(cta.label)}</a></p>`,
    '<p style="color:#6b7280">DoctoresRD</p>',
    "</div>",
  ].join("");
}

/** Approval or rejection email for a doctor (rejection lists the common reasons). */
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
  const note = input.note?.trim() || "";
  const resubmitUrl = `${url}#verification`;
  const intro = [
    `Hola, ${input.name}:`,
    `Tu solicitud de verificación${exq} en DoctoresRD no fue aprobada.`,
  ];
  const noteLines = note ? [`Nota del equipo de DoctoresRD: ${note}`] : [];
  const outro = [
    "Corrige tus datos y vuelve a solicitar la verificación desde tu perfil (sección «Verificación de exequátur», botón «Solicitar verificación de nuevo»). Tu solicitud vuelve a la cola de revisión de inmediato.",
  ];
  return {
    to: input.to,
    subject: "Tu solicitud de verificación en DoctoresRD no fue aprobada",
    text: [
      ...intro,
      "",
      "Motivos comunes:",
      ...DOCTOR_REJECTION_REASONS.map((r) => `- ${r}`),
      "",
      ...noteLines,
      ...(noteLines.length ? [""] : []),
      ...outro,
      "",
      `Solicitar de nuevo: ${resubmitUrl}`,
      "",
      "DoctoresRD",
    ].join("\n"),
    html: rejectionHtml({
      intro,
      reasonsTitle: "Motivos comunes:",
      reasons: DOCTOR_REJECTION_REASONS,
      note: note || null,
      outro,
      cta: { label: "Solicitar verificación de nuevo", url: resubmitUrl },
    }),
    tag: "doctor_rejected",
  };
}

/** Common reasons a doctor's verification is not approved (listed in the rejection email). */
const DOCTOR_REJECTION_REASONS: readonly string[] = [
  "Exequátur inválido o ilegible.",
  "El exequátur no coincide con el nombre del perfil.",
  "Documento vencido.",
  "Datos incompletos.",
  "La especialidad no coincide con la del exequátur.",
  "Foto o identidad no verificable.",
];

/** Rejection email body: intro, bullet list of common reasons, optional admin note, CTA. */
export function rejectionHtml(input: {
  intro: string[];
  reasonsTitle: string;
  reasons: readonly string[];
  note: string | null;
  outro: string[];
  cta: { label: string; url: string };
}): string {
  const e = escapeHtml;
  return [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#111827;line-height:1.5">',
    ...input.intro.map((p) => `<p>${e(p)}</p>`),
    `<p><strong>${e(input.reasonsTitle)}</strong></p>`,
    `<ul>${input.reasons.map((r) => `<li>${e(r)}</li>`).join("")}</ul>`,
    input.note
      ? `<p style="background:#eff6ff;border-left:4px solid #1d4ed8;padding:8px 12px"><strong>Nota del equipo de DoctoresRD:</strong> ${e(input.note)}</p>`
      : "",
    ...input.outro.map((p) => `<p>${e(p)}</p>`),
    `<p><a href="${e(input.cta.url)}" style="display:inline-block;background:#1d4ed8;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">${e(input.cta.label)}</a></p>`,
    '<p style="color:#6b7280">DoctoresRD</p>',
    "</div>",
  ].join("");
}
