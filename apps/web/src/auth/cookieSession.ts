/**
 * The JWT lives in an httpOnly cookie set by the API; browser storage only keeps
 * this marker (so the UI knows a session exists). Old sessions that still have a
 * real JWT in localStorage keep working: it is sent once as Bearer, the API turns
 * it into the cookie, and the stored value is replaced by the marker.
 */
export const COOKIE_SESSION = "cookie";
const STORAGE_TOKEN_KEYS = ["doctoresrd-doctor-token", "doctoresrd-account-token", "doctoresrd_admin_token"];

/** Looks like a JWT. */
export function isJwt(token: string | null | undefined): token is string {
  return typeof token === "string" && token.split(".").length === 3;
}

/** After the API accepted `token` (and set the cookie), drop the JWT from storage. */
export function migrateStoredJwt(token: string): void {
  try {
    for (const k of STORAGE_TOKEN_KEYS) {
      if (localStorage.getItem(k) === token) {
        if (k !== "doctoresrd_admin_token") rememberSubject(token);
        localStorage.setItem(k, COOKIE_SESSION);
      }
    }
  } catch {
    /* ignore */
  }
}

const API_URL = import.meta.env?.VITE_API_URL ?? "http://localhost:3001";

/** Clears the httpOnly cookie(s) on the API (fire and forget). */
export function serverLogout(scope: "session" | "admin"): void {
  try {
    void fetch(`${API_URL}/auth/logout`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-DRD-CSRF": "1" },
      body: JSON.stringify({ scope }),
    }).catch(() => undefined);
  } catch {
    /* ignore */
  }
}

/** Non-secret user id of the cookie session (UI only, e.g. "Corregir" on own entries). */
const SESSION_SUB_KEY = "doctoresrd-session-sub";

/** Subject of a JWT (no signature check; display only). */
export function jwtSubject(token: string): string | null {
  try {
    const part = token.split(".")[1] ?? "";
    const json = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof json.sub === "string" ? json.sub : null;
  } catch {
    return null;
  }
}

/** Remembers who is logged in. */
export function rememberSubject(token: string): void {
  try {
    const sub = isJwt(token) ? jwtSubject(token) : null;
    if (sub) localStorage.setItem(SESSION_SUB_KEY, sub);
  } catch {
    /* ignore */
  }
}

/** Remembered subject. */
export function storedSubject(): string | null {
  try {
    return localStorage.getItem(SESSION_SUB_KEY);
  } catch {
    return null;
  }
}

/** Forgets the subject. */
export function forgetSubject(): void {
  try {
    localStorage.removeItem(SESSION_SUB_KEY);
  } catch {
    /* ignore */
  }
}
