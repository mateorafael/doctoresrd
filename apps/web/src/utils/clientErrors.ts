/**
 * Tiny browser error reporter → POST /client-errors (recorded as `client.error`
 * in /admin → Registro). Sends no personal data: page path only (no query
 * string), emails/long digit runs scrubbed, capped per page load, deduped.
 * Uses text/plain + keepalive so there's no CORS preflight and it survives unload.
 */
import type { ClientErrorReport } from "./events";

const API_URL = import.meta.env?.VITE_API_URL ?? "http://localhost:3001";
/** Max error reports per page load. */
export const MAX_REPORTS_PER_PAGE = 10;
const RELEASE = (import.meta.env?.VITE_RELEASE as string | undefined) ?? undefined;

let sent = 0;
const seen = new Set<string>();
/** Sends a report (sendBeacon, falling back to fetch). */
let transport: (url: string, body: string) => void = (url, body) => {
  try {
    void fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body,
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* never throw from the reporter */
  }
};

/** Tests: capture instead of sending. */
export function setClientErrorTransport(fn: (url: string, body: string) => void): void {
  transport = fn;
}

/** Test hook: resets the reporter. */
export function resetClientErrorReporterForTests(): void {
  sent = 0;
  seen.clear();
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const DIGITS_RE = /\d[\d\s().-]{6,}\d/g;
const BEARER_RE = /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi;

/** Remove personal data / tokens from free text. */
export function scrubText(value: string, max = 500): string {
  return String(value)
    .replace(BEARER_RE, "Bearer [REDACTED]")
    .replace(EMAIL_RE, "[email]")
    .replace(DIGITS_RE, (m) => (/^\d{4}-\d{2}-\d{2}/.test(m) ? m : "[num]"))
    .slice(0, max);
}

/** URL without query or hash (no personal data). */
function pathOnly(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url, "http://x");
    return u.pathname;
  } catch {
    return url.split(/[?#]/)[0];
  }
}

/** Builds an error report. */
export function buildClientErrorReport(input: {
  kind: ClientErrorReport["kind"];
  message: string;
  stack?: string;
  page?: string;
  apiPath?: string;
  status?: number;
  requestId?: string;
  userAgent?: string;
}): ClientErrorReport {
  return {
    kind: input.kind,
    message: scrubText(input.message || "Error", 500),
    ...(input.stack ? { stack: scrubText(input.stack, 2000) } : {}),
    ...(input.page ? { page: pathOnly(input.page) } : {}),
    ...(input.apiPath ? { apiPath: pathOnly(input.apiPath) } : {}),
    ...(typeof input.status === "number" ? { status: input.status } : {}),
    ...(input.requestId ? { requestId: input.requestId } : {}),
    ...(input.userAgent ? { userAgent: input.userAgent.slice(0, 300) } : {}),
    ...(RELEASE ? { release: RELEASE } : {}),
  };
}

/** Report one error (deduped, max MAX_REPORTS_PER_PAGE per page load). Returns true if sent. */
export function reportClientError(input: Parameters<typeof buildClientErrorReport>[0]): boolean {
  const g = typeof window !== "undefined" ? window : undefined;
  const report = buildClientErrorReport({
    page: g?.location?.pathname,
    userAgent: typeof navigator !== "undefined" ? navigator.userAgent : undefined,
    ...input,
  });
  const key = `${report.kind}|${report.message}|${report.apiPath ?? ""}`;
  if (seen.has(key) || sent >= MAX_REPORTS_PER_PAGE) return false;
  seen.add(key);
  sent += 1;
  transport(`${API_URL}/client-errors`, JSON.stringify(report));
  return true;
}

let installed = false;

/** window.onerror + unhandledrejection → reportClientError. Call once in main.tsx. */
export function installClientErrorReporter(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (e: ErrorEvent) => {
    // Ignore resource load errors (img/script 404s have no message) and cross-origin "Script error."
    if (!e.message || e.message === "Script error.") return;
    reportClientError({ kind: "error", message: e.message, stack: e.error?.stack });
  });
  window.addEventListener("unhandledrejection", (e: PromiseRejectionEvent) => {
    const r = e.reason as { name?: string; message?: string; stack?: string; status?: number } | undefined;
    // API errors are reported by the API client already (5xx only).
    if (r && r.name === "ApiError") return;
    reportClientError({
      kind: "unhandledrejection",
      message: r?.message ?? String(e.reason ?? "unhandled rejection"),
      stack: r?.stack,
    });
  });
}
