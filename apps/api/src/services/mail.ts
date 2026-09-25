/**
 * Minimal transactional email module (Resend HTTP API, no SDK dependency).
 *
 * Env:
 *   RESEND_API_KEY  – API key from https://resend.com (starts with "re_")
 *   MAIL_FROM       – verified sender, e.g. "DoctoresRD <citas@doctoresrd.com>"
 *   MAIL_REPLY_TO   – optional default Reply-To
 *
 * When not configured, sendMail() never throws: it logs a short line (no
 * recipient address, no body) and returns { sent: false, reason: "not_configured" }.
 * Reusable for cancellation emails, password reset, and a future "report a problem" form.
 */

export const RESEND_API_URL = "https://api.resend.com/emails";
const SEND_TIMEOUT_MS = 10_000;

export type MailMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  /** Short label for logs only (e.g. "booking_cancelled"). */
  tag?: string;
};

export type MailResult =
  | { sent: true; id?: string }
  | { sent: false; reason: "not_configured" | "invalid_recipient" | "send_failed" };

export type MailMode = "configured" | "not_configured";

export type MailHttpClient = { fetch: typeof fetch };

let httpClient: MailHttpClient = { fetch: globalThis.fetch.bind(globalThis) };

/** Inject a mock fetch for tests. */
export function setMailHttpClient(client: MailHttpClient): void {
  httpClient = client;
}

export function resetMailHttpClient(): void {
  httpClient = { fetch: globalThis.fetch.bind(globalThis) };
}

/** Names of missing env vars (never values). */
export function getMissingMailEnv(): string[] {
  return ["RESEND_API_KEY", "MAIL_FROM"].filter((k) => !process.env[k]?.trim());
}

export function isMailConfigured(): boolean {
  return getMissingMailEnv().length === 0;
}

export function getMailMode(): MailMode {
  return isMailConfigured() ? "configured" : "not_configured";
}

const EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export function isValidEmail(value: string | undefined | null): boolean {
  return Boolean(value && EMAIL_RE.test(value.trim()));
}

export async function sendMail(msg: MailMessage): Promise<MailResult> {
  const tag = msg.tag ?? "email";
  if (!isMailConfigured()) {
    console.warn(
      `[mail] not configured (missing: ${getMissingMailEnv().join(", ")}); skipped "${tag}" email`
    );
    return { sent: false, reason: "not_configured" };
  }
  if (!isValidEmail(msg.to)) {
    console.warn(`[mail] invalid recipient; skipped "${tag}" email`);
    return { sent: false, reason: "invalid_recipient" };
  }

  const replyTo = msg.replyTo ?? process.env.MAIL_REPLY_TO?.trim();
  const body: Record<string, unknown> = {
    from: process.env.MAIL_FROM!.trim(),
    to: [msg.to.trim()],
    subject: msg.subject,
    text: msg.text,
    ...(msg.html ? { html: msg.html } : {}),
    ...(replyTo ? { reply_to: replyTo } : {}),
  };

  try {
    const res = await httpClient.fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
        "Content-Type": "application/json",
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
      console.warn(`[mail] send failed for "${tag}" email: HTTP ${res.status} ${detail}`.trim());
      return { sent: false, reason: "send_failed" };
    }
    let id: string | undefined;
    try {
      id = ((await res.json()) as { id?: string }).id;
    } catch {
      /* ignore */
    }
    return { sent: true, id };
  } catch (err) {
    const name = err instanceof Error ? err.name : "error";
    console.warn(`[mail] send failed for "${tag}" email: ${name}`);
    return { sent: false, reason: "send_failed" };
  }
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
