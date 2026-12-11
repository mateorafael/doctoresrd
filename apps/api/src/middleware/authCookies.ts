/**
 * httpOnly cookie sessions (the JWT never lives in browser JS storage).
 *
 * - Sign-in responses under /auth/* that carry a `token` also set it as an
 *   httpOnly, Secure (production), SameSite=Lax cookie: `drd_admin` for admins,
 *   `drd_session` for doctors / patients / pharmacies / laboratories.
 * - Transition: a request with a valid `Authorization: Bearer` token (old
 *   localStorage sessions) still works and gets the matching cookie, so nobody is
 *   logged out by the switch.
 * - CSRF (plus SameSite=Lax): a cookie-authenticated mutating request with a
 *   foreign Origin (or Sec-Fetch-Site: cross-site) is rejected unless it sends the
 *   custom `X-DRD-CSRF` header (which forces a CORS preflight).
 * - POST /auth/logout clears the cookies.
 * Session-version revocation is unchanged: every cookie token goes through verifyToken.
 */
import type { Request, Response, NextFunction, Router as RouterT } from "express";
import { Router } from "express";
import { isProduction } from "../config/security";
import { tokenTtl, verifyToken, type TokenRole } from "./auth";

const SESSION_COOKIE = "drd_session";
const ADMIN_COOKIE = "drd_admin";
const CSRF_HEADER = "x-drd-csrf";

/** Parses a Cookie header. */
export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 1) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (!k || k in out) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

/** The cookie token for this request (admin cookie for /admin*, else the session cookie). */
export function cookieToken(req: Request): string | null {
  const c = parseCookies(req.headers.cookie);
  const isAdminPath = /^\/admin(\/|$|\?)/.test(req.originalUrl || req.url || "");
  const first = isAdminPath ? c[ADMIN_COOKIE] : c[SESSION_COOKIE];
  const second = isAdminPath ? c[SESSION_COOKIE] : c[ADMIN_COOKIE];
  return first || second || null;
}

/** "12h"/"30d" style lifetime in ms. */
function ttlMs(ttl: string): number {
  const m = /^(\d+)([smhd]?)$/.exec(ttl);
  if (!m) return 3 * 86_400_000;
  const n = Number(m[1]);
  const mult = { "": 1000, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] as "" | "s" | "m" | "h" | "d"];
  return n * mult;
}

/** Cookie domain shared by the site and API (production only). */
function cookieDomain(): string | undefined {
  const d = process.env.AUTH_COOKIE_DOMAIN?.trim();
  return d || undefined;
}

/** HttpOnly, Secure, SameSite cookie options. */
function baseCookie() {
  return {
    httpOnly: true,
    secure: isProduction(),
    sameSite: "lax" as const,
    path: "/",
    ...(cookieDomain() ? { domain: cookieDomain() } : {}),
  };
}

/** Sets the auth cookie for a role. */
function setAuthCookie(res: Response, token: string, role: TokenRole): void {
  res.cookie(role === "admin" ? ADMIN_COOKIE : SESSION_COOKIE, token, { ...baseCookie(), maxAge: ttlMs(tokenTtl(role)) });
}

/** Clears session and/or admin cookies. */
function clearAuthCookies(res: Response, which: "all" | "session" | "admin" = "all"): void {
  if (which !== "admin") res.clearCookie(SESSION_COOKIE, baseCookie());
  if (which !== "session") res.clearCookie(ADMIN_COOKIE, baseCookie());
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Reads the token from the cookie and enforces CSRF for cookie-authenticated writes. */
export function authCookieMiddleware(allowedOrigins: string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const header = req.headers.authorization;
    const hasBearer = Boolean(header && header.startsWith("Bearer "));
    const cookies = parseCookies(req.headers.cookie);
    const hasCookie = Boolean(cookies[SESSION_COOKIE] || cookies[ADMIN_COOKIE]);

    // CSRF: only cookie-authenticated (no Bearer) state-changing requests.
    if (!hasBearer && hasCookie && !SAFE_METHODS.has(req.method)) {
      // Browsers always send Origin (or at least Sec-Fetch-Site) on cross-site
      // POSTs: reject a foreign Origin or a cross-site fetch unless the custom
      // header (only settable after a CORS preflight from an allowed origin) is
      // present. Non-browser clients send neither and are not a CSRF vector.
      const origin = req.headers.origin;
      const site = req.headers["sec-fetch-site"];
      const foreignOrigin = typeof origin === "string" && !allowedOrigins.includes(origin.replace(/\/+$/, ""));
      const crossSite = !origin && site === "cross-site";
      if ((foreignOrigin || crossSite) && req.headers[CSRF_HEADER] !== "1") {
        res.status(403).json({ error: "Solicitud rechazada (CSRF).", code: "CSRF_REJECTED" });
        return;
      }
    }

    // Transition: valid Bearer (old localStorage session) → matching cookie.
    if (hasBearer) {
      const token = header!.slice("Bearer ".length).trim();
      try {
        const p = verifyToken(token);
        const name = p.role === "admin" ? ADMIN_COOKIE : SESSION_COOKIE;
        if (cookies[name] !== token) setAuthCookie(res, token, p.role);
      } catch {
        /* invalid bearer: the route answers 401 as before */
      }
    }

    // Sign-in responses under /auth/* → cookie.
    if ((req.originalUrl || "").startsWith("/auth/")) {
      const json = res.json.bind(res);
      res.json = (body?: unknown) => {
        const tok = body && typeof body === "object" ? (body as { token?: unknown }).token : undefined;
        if (typeof tok === "string" && res.statusCode >= 200 && res.statusCode < 300 && !res.headersSent) {
          try {
            const p = verifyToken(tok);
            setAuthCookie(res, tok, p.role);
          } catch {
            /* not a session token (e.g. purpose tokens) */
          }
        }
        return json(body);
      };
    }
    next();
  };
}

/** Logout endpoint. */
export const logoutRouter: RouterT = Router();
/** Clears the auth cookies. */
logoutRouter.post("/logout", (req, res) => {
  const scope = (req.body as { scope?: unknown } | undefined)?.scope;
  clearAuthCookies(res, scope === "admin" || scope === "session" ? scope : "all");
  res.json({ ok: true });
});
