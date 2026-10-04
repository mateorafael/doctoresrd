/**
 * Phase 4 — emails to pharmacies / laboratories (Spanish), sent through the
 * existing mail module (Resend). When mail isn't configured (no RESEND_API_KEY /
 * MAIL_FROM) sendMail() records `mail.skipped_unconfigured` and nothing breaks:
 * the in-app status (Perfil) and alerts are the source of truth.
 *
 * No patient data in emails: the voided-receta email only says there is an alert
 * to review in DoctoresRD (the details need a login).
 */
import { formatDrDate } from "@doctoresrd/shared";
import { escapeHtml, sendMail, type MailMessage, type MailResult } from "./mail";
import { moduleLogger } from "../observability/logger";

const log = moduleLogger("facility-emails");

export type FacilityEmailTarget = { email: string; name: string; kind: "pharmacy" | "laboratory" };

function siteUrl(): string {
  const frontend = process.env.FRONTEND_URL?.split(",")[0]?.trim() || "https://www.doctoresrd.com";
  return frontend.replace(/\/$/, "");
}

function profileUrl(kind: FacilityEmailTarget["kind"]): string {
  return `${siteUrl()}/${kind === "laboratory" ? "laboratorio" : "farmacia"}`;
}

function html(paragraphs: string[], cta?: { label: string; url: string }): string {
  const e = escapeHtml;
  return [
    '<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#111827;line-height:1.5">',
    ...paragraphs.map((p) => `<p>${e(p)}</p>`),
    cta
      ? `<p><a href="${e(cta.url)}" style="display:inline-block;background:#ea580c;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">${e(cta.label)}</a></p>`
      : "",
    '<p style="color:#6b7280">DoctoresRD</p>',
    "</div>",
  ].join("");
}

export function buildFacilityVerificationEmail(input: {
  facility: FacilityEmailTarget;
  action: "approve" | "reject";
  /** Rejection reason (shown to the facility). */
  note?: string | null;
  /** Approval: valid until (ISO). */
  licenseVerifiedUntil?: string | null;
}): MailMessage {
  const { facility } = input;
  const what = facility.kind === "laboratory" ? "tu laboratorio" : "tu farmacia";
  const url = profileUrl(facility.kind);
  if (input.action === "approve") {
    const until = input.licenseVerifiedUntil ? formatDrDate(input.licenseVerifiedUntil, "es", "long") : null;
    const lines = [
      `Hola, ${facility.name}:`,
      `Verificamos el RNC y la habilitación de Salud Pública de ${what}. Ya puedes buscar pacientes por cédula en DoctoresRD.`,
      ...(until ? [`La verificación vence el ${until}. Antes de esa fecha envíanos tu habilitación vigente para renovarla.`] : []),
    ];
    return {
      to: facility.email,
      subject: `${facility.name}: cuenta verificada en DoctoresRD`,
      text: [...lines, "", `Entrar: ${url}`, "", "DoctoresRD"].join("\n"),
      html: html(lines, { label: "Entrar a DoctoresRD", url }),
      tag: "facility_verified",
    };
  }
  const reason = input.note?.trim() || "—";
  const lines = [
    `Hola, ${facility.name}:`,
    `No pudimos verificar ${what} en DoctoresRD.`,
    `Motivo: ${reason}`,
    "Corrige tus datos legales en tu Perfil: tu cuenta vuelve a revisión automáticamente.",
  ];
  return {
    to: facility.email,
    subject: `${facility.name}: no pudimos verificar tu cuenta en DoctoresRD`,
    text: [...lines, "", `Perfil: ${url}`, "", "DoctoresRD"].join("\n"),
    html: html(lines, { label: "Ir a mi Perfil", url }),
    tag: "facility_rejected",
  };
}

export function buildPrescriptionVoidedEmail(input: { facility: FacilityEmailTarget }): MailMessage {
  const url = profileUrl(input.facility.kind);
  const lines = [
    `Hola, ${input.facility.name}:`,
    "Un médico corrigió una receta que tu farmacia ya había despachado. La receta original quedó anulada.",
    "Entra a DoctoresRD para ver la alerta y contacta al paciente.",
  ];
  return {
    to: input.facility.email,
    subject: "Alerta: una receta que despachaste fue anulada",
    text: [...lines, "", `Ver alertas: ${url}`, "", "DoctoresRD"].join("\n"),
    html: html(lines, { label: "Ver alertas", url }),
    tag: "prescription_voided",
  };
}

/** Fire-and-forget: sendMail never throws; this also guards against bugs in the builders. */
export function sendFacilityEmail(build: () => MailMessage): Promise<MailResult | null> {
  return Promise.resolve()
    .then(() => sendMail(build()))
    .catch((err) => {
      log.warn({ err: { message: (err as Error)?.message } }, "facility email failed");
      return null;
    });
}
