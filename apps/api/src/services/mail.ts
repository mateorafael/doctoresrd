/**
 * Minimal transactional email module (Resend HTTP API, no SDK dependency).
 *
 * Env:
 *   RESEND_API_KEY  – API key from https://resend.com (starts with "re_")
 *   MAIL_FROM       – verified sender, e.g. "DoctoresRD <citas@doctoresrd.com>"
 *   MAIL_REPLY_TO   – optional default Reply-To
 *
 * When not configured, sendMail() never throws: it records a
 * `mail.skipped_unconfigured` event (masked recipient, no body) and returns
 * { sent: false, reason: "not_configured" }. Sent/failed emails are recorded too.
 * Reusable for cancellation emails, password reset, and a future "report a problem" form.
 */

import { isDemoMode } from "../config/demoMode";
import { recordEvent } from "../observability/events";
import { moduleLogger } from "../observability/logger";
import { maskEmail } from "../observability/redact";

const log = moduleLogger("mail");

/** Resend API endpoint. */
export const RESEND_API_URL = "https://api.resend.com/emails";
const SEND_TIMEOUT_MS = 10_000;

/** An email to send. */
export type MailMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  /** Overrides MAIL_FROM (Auxiliares: no-responder@doctoresrd.com). */
  from?: string;
  /** Short label for logs only (e.g. "booking_cancelled"). */
  tag?: string;
  /** Doctor the email relates to (Registro filter only; never sent). */
  doctorId?: string;
  /** Adjuntos (Resend: filename + content base64). */
  attachments?: { filename: string; content: string }[];
  /** Resend Idempotency-Key: reintentos no duplican el correo. */
  idempotencyKey?: string;
};

/** Send outcome. */
export type MailResult =
  | { sent: true; id?: string }
  | { sent: false; reason: "not_configured" | "invalid_recipient" | "send_failed" };

type MailMode = "configured" | "not_configured";

type MailHttpClient = { fetch: typeof fetch };

let httpClient: MailHttpClient = { fetch: globalThis.fetch.bind(globalThis) };

/** Inject a mock fetch for tests. */
export function setMailHttpClient(client: MailHttpClient): void {
  httpClient = client;
}

/** Test hook: resets the HTTP client. */
export function resetMailHttpClient(): void {
  httpClient = { fetch: globalThis.fetch.bind(globalThis) };
}

/** Names of missing env vars (never values). */
export function getMissingMailEnv(): string[] {
  return ["RESEND_API_KEY", "MAIL_FROM"].filter((k) => !process.env[k]?.trim());
}

/** Whether a mail key is set. */
export function isMailConfigured(): boolean {
  return getMissingMailEnv().length === 0;
}

/** Mail mode: off, log or live. */
export function getMailMode(): MailMode {
  return isMailConfigured() ? "configured" : "not_configured";
}

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** Basic email check. */
export function isValidEmail(value: string | undefined | null): boolean {
  return Boolean(value && EMAIL_RE.test(value.trim()));
}

/** Sends an email (logs only when not configured). */
export async function sendMail(msg: MailMessage): Promise<MailResult> {
  const tag = msg.tag ?? "email";
  const to = msg.to ? maskEmail(msg.to) : null;
  if (isDemoMode()) {
    // Demo sink: nothing leaves the process. Only the tag and the masked recipient are logged.
    recordEvent({
      type: "mail.skipped_unconfigured",
      summary: `Correo "${tag}" no enviado: modo demo (se descarta)`,
      doctorId: msg.doctorId ?? null,
      details: { tag, to, demo: true },
    });
    return { sent: false, reason: "not_configured" };
  }
  if (!isMailConfigured()) {
    const missing = getMissingMailEnv();
    recordEvent({
      type: "mail.skipped_unconfigured",
      summary: `Correo "${tag}" no enviado: el correo no está configurado (faltan ${missing.join(", ")})`,
      doctorId: msg.doctorId ?? null,
      details: { tag, to, missingEnv: missing },
    });
    return { sent: false, reason: "not_configured" };
  }
  if (!isValidEmail(msg.to)) {
    recordEvent({
      type: "mail.failed",
      level: "warn",
      summary: `Correo "${tag}" no enviado: dirección de correo inválida`,
      doctorId: msg.doctorId ?? null,
      details: { tag, reason: "invalid_recipient" },
    });
    return { sent: false, reason: "invalid_recipient" };
  }

  const replyTo = msg.replyTo ?? process.env.MAIL_REPLY_TO?.trim();
  const body: Record<string, unknown> = {
    from: msg.from?.trim() || process.env.MAIL_FROM!.trim(),
    to: [msg.to.trim()],
    subject: msg.subject,
    text: msg.text,
    ...(msg.html ? { html: msg.html } : {}),
    ...(replyTo ? { reply_to: replyTo } : {}),
    ...(msg.attachments?.length ? { attachments: msg.attachments } : {}),
  };

  try {
    const res = await httpClient.fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
        "Content-Type": "application/json",
        ...(msg.idempotencyKey ? { "Idempotency-Key": msg.idempotencyKey } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) {
      let detail = "";
      try {
        const data = (await res.json()) as { name?: string; message?: string };
        detail = data.name ?? "";
      } catch {
        /* ignore */
      }
      recordEvent({
        type: "mail.failed",
        summary: `Falló el envío del correo "${tag}" (Resend HTTP ${res.status}${detail ? ` ${detail}` : ""})`,
        doctorId: msg.doctorId ?? null,
        details: { tag, to, httpStatus: res.status, providerError: detail || null },
      });
      return { sent: false, reason: "send_failed" };
    }
    let id: string | undefined;
    try {
      id = ((await res.json()) as { id?: string }).id;
    } catch {
      /* ignore */
    }
    recordEvent({
      type: "mail.sent",
      summary: `Correo "${tag}" enviado`,
      doctorId: msg.doctorId ?? null,
      details: { tag, to, providerId: id ?? null },
    });
    return { sent: true, id };
  } catch (err) {
    const name = err instanceof Error ? err.name : "error";
    log.warn({ tag, errName: name }, "mail send threw");
    recordEvent({
      type: "mail.failed",
      summary: `Falló el envío del correo "${tag}" (${name === "TimeoutError" ? "tiempo de espera agotado" : "error de red"})`,
      doctorId: msg.doctorId ?? null,
      details: { tag, to, error: name },
    });
    return { sent: false, reason: "send_failed" };
  }
}

/** HTML-escapes text. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
