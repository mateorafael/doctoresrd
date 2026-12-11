/**
 * Admin session in the browser.
 */
import { COOKIE_SESSION, serverLogout } from "./cookieSession";

/** Admin JWT session helpers (separate from doctor portal session). */
const ADMIN_TOKEN_KEY = "doctoresrd_admin_token";

/** Admin token marker. */
export function getAdminToken(): string | null {
  try {
    return localStorage.getItem(ADMIN_TOKEN_KEY);
  } catch {
    return null;
  }
}

/** Saves the admin session. */
export function setAdminToken(token: string): void {
  try {
    // The JWT itself is in the httpOnly drd_admin cookie.
    void token;
    localStorage.setItem(ADMIN_TOKEN_KEY, COOKIE_SESSION);
  } catch {
    /* ignore */
  }
}

/** User-initiated admin logout: clears the cookie on the API too. */
export function logoutAdmin(): void {
  serverLogout("admin");
  clearAdminSession();
}

/** Clears the admin session. */
export function clearAdminSession(): void {
  try {
    localStorage.removeItem(ADMIN_TOKEN_KEY);
  } catch {
    /* ignore */
  }
}
