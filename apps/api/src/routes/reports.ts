/**
 * Public problem reports about a profile or listing.
 */
import { Router } from "express";
import {
  isProblemReportHoneypotHit,
  validateProblemReport,
} from "@doctoresrd/shared";
import { extractBearer, verifyToken, type AuthPayload } from "../middleware/auth";
import {
  REPORTS_PER_IP_PER_HOUR,
  reportRateLimiter,
  submitProblemReport,
} from "../services/problemReports";
import { getClientIp, hashClientIp } from "../services/reviewSecurity";
import { moduleLogger } from "../observability/logger";

const log = moduleLogger("reports");

/** Report routes. */
export const reportsRouter = Router();

/** Reply after a report. */
export const REPORT_SUCCESS_MESSAGE = "Gracias, recibimos tu reporte.";

/** Doctor or admin token if present and valid; anonymous otherwise. */
function tryGetAnyAuth(token: string | null): AuthPayload | null {
  if (!token) return null;
  try {
    return verifyToken(token);
  } catch {
    return null;
  }
}

/** Public: anyone can report a problem (rate-limited per IP, honeypot). */
reportsRouter.post("/", async (req, res) => {
  const ipHash = hashClientIp(getClientIp(req));

  if (reportRateLimiter.isLimited(ipHash)) {
    res.setHeader("Retry-After", String(reportRateLimiter.retryAfterSeconds(ipHash)));
    res.status(429).json({
      error: `Enviaste demasiados reportes (máximo ${REPORTS_PER_IP_PER_HOUR} por hora). Intenta más tarde.`,
      code: "RATE_LIMITED",
    });
    return;
  }

  // Bots fill the hidden field: pretend success, store/email nothing.
  if (isProblemReportHoneypotHit(req.body)) {
    reportRateLimiter.record(ipHash);
    log.warn("honeypot hit; report dropped");
    res.status(201).json({ ok: true, message: REPORT_SUCCESS_MESSAGE });
    return;
  }

  const parsed = validateProblemReport(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: parsed.error, code: parsed.code, field: parsed.field });
    return;
  }

  reportRateLimiter.record(ipHash);
  const report = await submitProblemReport(parsed.value, {
    auth: tryGetAnyAuth(extractBearer(req)),
    submitterIpHash: ipHash,
  });
  res.status(201).json({ ok: true, id: report.id, message: REPORT_SUCCESS_MESSAGE });
});
