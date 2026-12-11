/**
 * POST /client-errors — tiny browser error reporter (window.onerror,
 * unhandledrejection, React error boundary, failed 5xx API calls).
 * Public, rate-limited per IP and globally, 8 KB max, no personal data kept:
 * messages/stacks are scrubbed, URLs lose their query string.
 * Records a `client.error` event in the Registro. Answers 204.
 */
import express, { Router } from "express";
import {
  CLIENT_ERROR_KINDS,
  CLIENT_ERROR_MAX_BYTES,
  type ClientErrorReport,
} from "@doctoresrd/shared";
import { recordEvent } from "../observability/events";
import { sendError } from "../observability/errors";
import { redactText, stripQuery } from "../observability/redact";
import { SlidingWindowRateLimiter } from "../services/rateLimit";
import { getClientIp, hashClientIp } from "../services/reviewSecurity";
import { extractBearer, verifyToken } from "../middleware/auth";

/** Browser error reports allowed per IP per window. */
export const CLIENT_ERRORS_PER_IP = 10;
const CLIENT_ERRORS_WINDOW_MS = 10 * 60 * 1000;
const CLIENT_ERRORS_GLOBAL_PER_HOUR = 300;

const clientErrorIpLimiter = new SlidingWindowRateLimiter(CLIENT_ERRORS_PER_IP, CLIENT_ERRORS_WINDOW_MS);
const clientErrorGlobalLimiter = new SlidingWindowRateLimiter(
  CLIENT_ERRORS_GLOBAL_PER_HOUR,
  60 * 60 * 1000
);

/** Test hook: clears the limits. */
export function resetClientErrorLimitsForTests(): void {
  clientErrorIpLimiter.reset();
  clientErrorGlobalLimiter.reset();
}

/** Trimmed string up to max chars. */
function str(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t ? redactText(t, max) : undefined;
}

/** Validate + scrub a report. Returns null when unusable. */
function sanitizeClientError(raw: unknown): ClientErrorReport | null {
  if (!raw || typeof raw !== "object") return null;
  const b = raw as Record<string, unknown>;
  const kind = (CLIENT_ERROR_KINDS as readonly string[]).includes(String(b.kind))
    ? (b.kind as ClientErrorReport["kind"])
    : null;
  const message = str(b.message, 500);
  if (!kind || !message) return null;
  const report: ClientErrorReport = { kind, message };
  const stack = str(b.stack, 2000);
  if (stack) report.stack = stack;
  const page = str(typeof b.page === "string" ? stripQuery(b.page) : undefined, 300);
  if (page) report.page = page;
  const apiPath = str(typeof b.apiPath === "string" ? stripQuery(b.apiPath) : undefined, 300);
  if (apiPath) report.apiPath = apiPath;
  if (typeof b.status === "number" && Number.isFinite(b.status)) report.status = Math.trunc(b.status);
  if (typeof b.requestId === "string" && /^[A-Za-z0-9._:-]{6,100}$/.test(b.requestId)) {
    report.requestId = b.requestId;
  }
  const ua = str(b.userAgent, 300);
  if (ua) report.userAgent = ua;
  const release = str(b.release, 60);
  if (release) report.release = release;
  return report;
}

const KIND_LABEL: Record<ClientErrorReport["kind"], string> = {
  error: "Error de JavaScript",
  unhandledrejection: "Promesa rechazada",
  api: "Falla de la API",
  boundary: "Pantalla de error",
};

/** Browser error reporting. */
export const clientErrorsRouter = Router();

/** Records a browser error (scrubbed). */
clientErrorsRouter.post(
  "/",
  // text/plain avoids a CORS preflight (sendBeacon / keepalive fetch).
  express.text({ type: ["text/plain", "application/json"], limit: CLIENT_ERROR_MAX_BYTES }),
  (req, res) => {
    const ipHash = hashClientIp(getClientIp(req));
    if (clientErrorIpLimiter.isLimited(ipHash) || clientErrorGlobalLimiter.isLimited("all")) {
      res.setHeader("Retry-After", String(Math.max(1, clientErrorIpLimiter.retryAfterSeconds(ipHash))));
      sendError(res, 429, "RATE_LIMITED", "Too many client error reports");
      return;
    }
    let parsed: unknown = req.body;
    if (typeof parsed === "string") {
      try {
        parsed = JSON.parse(parsed);
      } catch {
        sendError(res, 400, "INVALID_JSON", "Invalid JSON");
        return;
      }
    }
    const report = sanitizeClientError(parsed);
    if (!report) {
      sendError(res, 400, "INVALID_CLIENT_ERROR", "kind and message are required");
      return;
    }
    clientErrorIpLimiter.record(ipHash);
    clientErrorGlobalLimiter.record("all");

    let actor: { id: string; role: string } | null = null;
    const token = extractBearer(req);
    if (token) {
      try {
        const p = verifyToken(token);
        actor = { id: p.sub, role: p.role };
      } catch {
        /* anonymous */
      }
    }
    const where = report.kind === "api" && report.apiPath ? ` (${report.status ?? "?"} ${report.apiPath})` : "";
    recordEvent({
      // Link to the failing API call's id so both show up when searching it.
      ...(report.requestId ? { requestId: report.requestId } : {}),
      type: "client.error",
      summary: `${KIND_LABEL[report.kind]}${where}: ${report.message}`.slice(0, 280),
      doctorId: actor?.role === "doctor" ? actor.id : null,
      actorId: actor?.id ?? null,
      actorRole: actor?.role ?? null,
      details: { ...report, ipHash: ipHash.slice(0, 12) },
    });
    res.status(204).end();
  }
);
