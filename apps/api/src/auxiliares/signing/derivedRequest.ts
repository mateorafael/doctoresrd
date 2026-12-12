/**
 * A request "view" for reusing a route handler on behalf of someone else (signing runs the
 * professional's own EMR handler with the professional's identity and the document content).
 *
 * It must NOT be built with Object.create(req): Express getters such as `req.ip` read
 * `this.socket`, and on Cloudflare Workers (node:http emulation) that getter uses a private
 * field (#socket) that only exists on the real IncomingMessage, so on a derived object it throws
 * "Cannot read private member #socket" (and the signature fails with RECORD_WRITE_FAILED).
 * Here every property that is not overridden is read from the REAL request, with the real
 * request as `this`, and functions stay bound to it.
 */
import type { Request } from "express";

/** Returns `req` with `overrides` layered on top; writes land on the overlay, never on `req`. */
export function deriveRequest(req: Request, overrides: Record<string, unknown>): Request {
  const own = new Map<PropertyKey, unknown>(Object.entries(overrides));
  return new Proxy(req, {
    get(target, prop) {
      if (own.has(prop)) return own.get(prop);
      const value: unknown = Reflect.get(target, prop, target);
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
    set(_target, prop, value) { own.set(prop, value); return true; },
    has(target, prop) { return own.has(prop) || Reflect.has(target, prop); },
  });
}
