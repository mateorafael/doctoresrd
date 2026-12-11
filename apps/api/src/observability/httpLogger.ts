/**
 * Access log: one structured line per request with method, path (no query
 * string), status, duration, user id + role, and error code. 5xx responses that
 * no one recorded yet also land in the Registro as error.unhandled.
 */
import type { RequestHandler } from "express";
import { recordEvent } from "./events";
import { moduleLogger } from "./logger";

const log = moduleLogger("http");

/** Quiet paths (health checks every few seconds). */
const QUIET = new Set(["/health"]);

/** Logs each request with status and duration. */
export const httpLogMiddleware: RequestHandler = (req, res, next) => {
  const started = process.hrtime.bigint();
  res.on("finish", () => {
    const durationMs = Math.round(Number(process.hrtime.bigint() - started) / 1e5) / 10;
    const status = res.statusCode;
    const path = (req.originalUrl || req.url || "").split("?")[0];
    const line: Record<string, unknown> = {
      method: req.method,
      path,
      status,
      durationMs,
      requestId: req.requestId,
    };
    if (req.auth) {
      line.userId = req.auth.sub;
      line.role = req.auth.role;
    }
    if (res.locals.errorCode) line.errorCode = res.locals.errorCode;
    const railwayId = req.headers["x-railway-request-id"];
    if (typeof railwayId === "string") line.railwayRequestId = railwayId.slice(0, 80);
    const msg = `${req.method} ${path} ${status} ${durationMs}ms`;
    if (status >= 500) log.error(line, msg);
    else if (status >= 400) log.warn(line, msg);
    else if (QUIET.has(path)) log.debug(line, msg);
    else log.info(line, msg);

    if (status >= 500 && !res.locals.eventRecorded) {
      recordEvent({
        requestId: req.requestId ?? null,
        actorId: req.auth?.sub ?? null,
        actorRole: req.auth?.role ?? null,
        type: "error.unhandled",
        summary: `Error del servidor (${status}) en ${req.method} ${path}`,
        details: {
          method: req.method,
          path,
          status,
          code: res.locals.errorCode ?? null,
          message: res.locals.errorOriginalMessage ?? null,
        },
      });
    }
  });
  next();
};
