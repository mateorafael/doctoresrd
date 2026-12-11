/**
 * "Reportar problema": store every report, then email the site owner.
 *
 * Env:
 *   REPORTS_TO – recipient (default rafaelarturomateo@gmail.com)
 *   (plus RESEND_API_KEY / MAIL_FROM from services/mail.ts)
 *
 * Email failure never fails the submission: the report is already stored and
 * visible in /admin → Reportes.
 */
import {
  DR_TIME_ZONE,
  problemReportTypeLabel,
  type ProblemReportInput,
} from "@doctoresrd/shared";
import { getPrimaryFrontendUrl } from "../config/origins";
import {
  addProblemReport,
  type StoredProblemReport,
} from "../data/reportStore";
import type { AuthPayload } from "../middleware/auth";
import { escapeHtml, isValidEmail, sendMail, type MailMessage } from "./mail";
import { SlidingWindowRateLimiter } from "./rateLimit";
import { recordEvent } from "../observability/events";
import { moduleLogger } from "../observability/logger";

const log = moduleLogger("reports");

/** Default recipient of problem reports. */
export const DEFAULT_REPORTS_TO = "rafaelarturomateo@gmail.com";
/** Reports allowed per IP per hour. */
export const REPORTS_PER_IP_PER_HOUR = 5;

/** Rate limiter for reports. */
export const reportRateLimiter = new SlidingWindowRateLimiter(
  REPORTS_PER_IP_PER_HOUR,
  60 * 60 * 1000
);

/** Recipient from the env, or the default. */
export function getReportsRecipient(): string {
  const configured = process.env.REPORTS_TO?.trim();
  return configured && isValidEmail(configured) ? configured : DEFAULT_REPORTS_TO;
}

/** Date in Spanish, Dominican time. */
function formatReportDate(iso: string): string {
  return new Intl.DateTimeFormat("es-DO", {
    timeZone: DR_TIME_ZONE,
    dateStyle: "long",
    timeStyle: "short",
    hour12: true,
  })
    .format(new Date(iso))
    .replace(/[\u00a0\u202f]/g, " ");
}

/** Problem report email. */
export function buildProblemReportEmail(
  report: StoredProblemReport,
  to: string = getReportsRecipient()
): MailMessage {
  const typeLabel = problemReportTypeLabel(report.type, "es");
  const user = report.userId ? `${report.userId} (${report.userRole ?? "?"})` : "No (visitante)";
  const adminUrl = `${getPrimaryFrontendUrl().replace(/\/$/, "")}/admin?tab=reportes`;
  const date = `${formatReportDate(report.createdAt)} (hora de República Dominicana)`;
  const fields: Array<[string, string]> = [
    ["Tipo", typeLabel],
    ["Email de contacto", report.contactEmail ?? "(no indicado)"],
    ["Página", report.pageUrl ?? "(desconocida)"],
    ["Usuario", user],
    ["Fecha", date],
    ["Navegador", report.userAgent ?? "(desconocido)"],
    ["ID del reporte", report.id],
  ];

  const text = [
    `Nuevo reporte de problema en DoctoresRD`,
    "",
    ...fields.map(([k, v]) => `${k}: ${v}`),
    "",
    "Descripción:",
    report.description,
    "",
    report.contactEmail
      ? "Responde a este correo para contestarle directamente a quien reportó."
      : "Quien reportó no dejó correo de contacto.",
    `Ver y marcar como resuelto: ${adminUrl}`,
  ].join("\n");

  const e = escapeHtml;
  const row = ([k, v]: [string, string]) =>
    `<tr><td style="padding:4px 12px 4px 0;color:#6b7280;vertical-align:top;white-space:nowrap">${e(k)}</td><td style="padding:4px 0;word-break:break-word">${e(v)}</td></tr>`;
  const html = `<!doctype html>
<html lang="es"><body style="margin:0;padding:24px;background:#f9fafb;font-family:Arial,Helvetica,sans-serif;color:#111827">
<div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px;border-top:4px solid #1d4ed8">
<h1 style="font-size:20px;margin:0 0 16px">Reporte: ${e(typeLabel)}</h1>
<p style="background:#eff6ff;border-left:4px solid #1d4ed8;padding:12px;margin:0 0 16px;white-space:pre-wrap">${e(report.description)}</p>
<table style="border-collapse:collapse;margin:12px 0;font-size:14px">
${fields.map(row).join("\n")}
</table>
<p><a href="${e(adminUrl)}" style="display:inline-block;background:#1d4ed8;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px">Abrir Reportes en el admin</a></p>
<p style="color:#6b7280;font-size:13px">${report.contactEmail ? "Responde a este correo para contestarle directamente a quien reportó." : "Quien reportó no dejó correo de contacto."}</p>
</div></body></html>`;

  return {
    to,
    subject: `[DoctoresRD] Reporte: ${typeLabel}`,
    text,
    html,
    ...(report.contactEmail && isValidEmail(report.contactEmail)
      ? { replyTo: report.contactEmail }
      : {}),
    tag: "problem_report",
  };
}

/** Stores the report, then tries to email it. Never throws on mail errors. */
export async function submitProblemReport(
  input: ProblemReportInput,
  meta: { auth?: AuthPayload | null; submitterIpHash?: string }
): Promise<StoredProblemReport> {
  const report = addProblemReport({
    ...input,
    ...(meta.auth ? { userId: meta.auth.sub, userRole: meta.auth.role } : {}),
    ...(meta.submitterIpHash ? { submitterIpHash: meta.submitterIpHash } : {}),
  });
  recordEvent({
    type: "report.created",
    summary: `Nuevo reporte de problema: ${problemReportTypeLabel(report.type, "es")}`,
    doctorId: meta.auth?.role === "doctor" ? meta.auth.sub : null,
    details: { reportId: report.id, reportType: report.type, pageUrl: report.pageUrl ?? null },
  });
  try {
    const result = await sendMail(buildProblemReportEmail(report));
    report.emailSent = result.sent;
  } catch (err) {
    log.warn({ reportId: report.id, errName: err instanceof Error ? err.name : "error" }, "report email failed");
    report.emailSent = false;
  }
  return report;
}
