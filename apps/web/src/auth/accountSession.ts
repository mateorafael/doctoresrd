/**
 * EMR phase 1: session for patient / pharmacy / laboratory accounts (the doctor
 * session in doctorSession.ts and the admin one are unchanged). One account
 * session at a time; a doctor login takes precedence in the nav.
 */
import { COOKIE_SESSION, forgetSubject, rememberSubject, serverLogout } from "./cookieSession";
import { DOCTOR_AUTH_EVENT, clearDoctorSession, isDoctorLoggedIn } from "./doctorSession";

/** Roles of non-doctor accounts. */
export type AccountRole = "patient" | "pharmacy" | "laboratory";
type SessionRole = AccountRole | "doctor";

const ACCOUNT_TOKEN_KEY = "doctoresrd-account-token";
const ACCOUNT_ROLE_KEY = "doctoresrd-account-role";
const ACCOUNT_NAME_KEY = "doctoresrd-account-name";
const ACCOUNT_AUTH_EVENT = "doctoresrd-account-auth";

/** True for a known account role. */
function isAccountRole(v: unknown): v is AccountRole {
  return v === "patient" || v === "pharmacy" || v === "laboratory";
}

/** Logged-in account role, if any. */
export function getAccountRole(): AccountRole | null {
  try {
    const role = localStorage.getItem(ACCOUNT_ROLE_KEY);
    return localStorage.getItem(ACCOUNT_TOKEN_KEY) && isAccountRole(role) ? role : null;
  } catch {
    return null;
  }
}

/** Token for `role` (or any account role when omitted), else null. */
export function getAccountToken(role?: AccountRole | AccountRole[]): string | null {
  try {
    const current = getAccountRole();
    if (!current) return null;
    if (role && !(Array.isArray(role) ? role : [role]).includes(current)) return null;
    return localStorage.getItem(ACCOUNT_TOKEN_KEY);
  } catch {
    return null;
  }
}

/** Notifies the app that login state changed. */
function notifyAccountAuthChanged(): void {
  try {
    window.dispatchEvent(new Event(ACCOUNT_AUTH_EVENT));
  } catch {
    /* ignore */
  }
}

/** Saves the account session. */
export function setAccountSession(token: string, role: AccountRole, name: string): void {
  // One identity at a time in this browser.
  if (isDoctorLoggedIn()) clearDoctorSession();
  try {
    // The JWT itself is in the httpOnly drd_session cookie.
    rememberSubject(token);
    localStorage.setItem(ACCOUNT_TOKEN_KEY, COOKIE_SESSION);
    localStorage.setItem(ACCOUNT_ROLE_KEY, role);
    localStorage.setItem(ACCOUNT_NAME_KEY, name);
  } catch {
    /* ignore */
  }
  notifyAccountAuthChanged();
}

/** User-initiated logout: clears the cookie on the API too. */
export function logoutAccount(): void {
  serverLogout("session");
  clearAccountSession();
}

/** Clears the account session. */
export function clearAccountSession(): void {
  try {
    localStorage.removeItem(ACCOUNT_TOKEN_KEY);
    localStorage.removeItem(ACCOUNT_ROLE_KEY);
    localStorage.removeItem(ACCOUNT_NAME_KEY);
    if (!isDoctorLoggedIn()) forgetSubject();
  } catch {
    /* ignore */
  }
  notifyAccountAuthChanged();
}

/** Who is logged in (doctor first), for the nav menus. */
export function getSessionRole(): SessionRole | null {
  if (isDoctorLoggedIn()) return "doctor";
  return getAccountRole();
}

/** Re-render on any login/logout (doctor, account, other tabs). */
export function subscribeSession(cb: () => void): () => void {
  window.addEventListener(DOCTOR_AUTH_EVENT, cb);
  window.addEventListener(ACCOUNT_AUTH_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(DOCTOR_AUTH_EVENT, cb);
    window.removeEventListener(ACCOUNT_AUTH_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

type NavItem = { to: string; labelKey: "navSearchDoctor" | "navSearchPatient" | "navProfile" | "navDoctor"; end?: boolean };

/**
 * Menus per role (spec): Doctor / Farmacia / Laboratorio: Buscar Médico · Buscar
 * Paciente · Perfil. Paciente: Buscar Médico · Perfil. Logged out: Buscar Médico · Login.
 */
export function navItemsFor(role: SessionRole | null): NavItem[] {
  const search: NavItem = { to: "/", labelKey: "navSearchDoctor", end: true };
  const patients: NavItem = { to: "/buscar-paciente", labelKey: "navSearchPatient" };
  switch (role) {
    case "doctor":
      return [search, patients, { to: "/doctor", labelKey: "navProfile" }];
    case "pharmacy":
      return [search, patients, { to: "/farmacia", labelKey: "navProfile" }];
    case "laboratory":
      return [search, patients, { to: "/laboratorio", labelKey: "navProfile" }];
    case "patient":
      return [search, { to: "/paciente", labelKey: "navProfile" }];
    default:
      return [search, { to: "/login", labelKey: "navDoctor" }];
  }
}

/** Profile page of a role. */
export function profilePathFor(role: AccountRole): string {
  return role === "patient" ? "/paciente" : role === "pharmacy" ? "/farmacia" : "/laboratorio";
}
