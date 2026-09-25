/**
 * Per-request context (request id + the Express request) carried through async
 * calls with AsyncLocalStorage, so the logger and the event log ("Registro")
 * can tag every line / event with the request id and the signed-in user
 * without threading them through every function.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

export type RequestContext = {
  requestId: string;
  method: string;
  path: string;
  startedAt: number;
  /** The live request, so req.auth (set later by the auth middleware) is visible. */
  req?: Request;
};

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
    }
  }
}

const storage = new AsyncLocalStorage<RequestContext>();

export const REQUEST_ID_HEADER = "X-Request-Id";

/** Short, readable id (12 hex chars) that Rafael can copy from an error message. */
export function generateRequestId(): string {
  return randomBytes(6).toString("hex");
}

const VALID_ID = /^[A-Za-z0-9._:-]{6,100}$/;

/** Accept a caller-supplied X-Request-Id only if it is short and safe to log. */
export function sanitizeRequestId(raw: unknown): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return VALID_ID.test(trimmed) ? trimmed : null;
}

export function getRequestContext(): RequestContext | undefined {
  return storage.getStore();
}

export function getRequestId(): string | undefined {
  return storage.getStore()?.requestId;
}

/** Signed-in user of the current request (from the verified JWT), if any. */
export function getRequestActor(): { id: string; role: string } | null {
  const auth = storage.getStore()?.req?.auth;
  return auth ? { id: auth.sub, role: auth.role } : null;
}

/** Run fn inside a context (tests, background jobs). */
export function runWithRequestContext<T>(ctx: RequestContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

/**
 * First middleware: pick/generate the request id, echo it in the response
 * header (exposed to the browser via CORS) and open the async context.
 */
export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId = sanitizeRequestId(req.headers["x-request-id"]) ?? generateRequestId();
  req.requestId = requestId;
  res.setHeader(REQUEST_ID_HEADER, requestId);
  const ctx: RequestContext = {
    requestId,
    method: req.method,
    path: req.path,
    startedAt: Date.now(),
    req,
  };
  storage.run(ctx, () => next());
}
