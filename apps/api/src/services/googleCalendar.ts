/**
 * Google Calendar OAuth + event helpers.
 * Uses fetch against Google APIs (no googleapis package).
 * Tokens are never logged.
 */

import {
  clearCalendarConnection,
  createOAuthState,
  getCalendarConnection,
  getCalendarStatus,
  setCalendarConnection,
  type CalendarConnection,
} from "../data/calendarStore";
import { getDoctor } from "../data/fake";
import { getPrimaryFrontendUrl } from "../config/origins";
import type { Booking } from "@doctoresrd/shared";

function isFakeDataEnabled(): boolean {
  return (process.env.USE_FAKE_DATA ?? "true").toLowerCase() !== "false";
}

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const GOOGLE_EVENTS_URL =
  "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo";

const SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/userinfo.email",
].join(" ");

export type CalendarStatus = {
  connected: boolean;
  email?: string;
  connectedAt?: string;
};

export type GoogleHttpClient = {
  fetch: typeof fetch;
};

let httpClient: GoogleHttpClient = { fetch: globalThis.fetch.bind(globalThis) };

/** Inject a mock fetch for tests. */
export function setGoogleHttpClient(client: GoogleHttpClient): void {
  httpClient = client;
}

export function resetGoogleHttpClient(): void {
  httpClient = { fetch: globalThis.fetch.bind(globalThis) };
}

export function isGoogleConfigured(): boolean {
  const id = process.env.GOOGLE_CLIENT_ID?.trim();
  const secret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const redirect = process.env.GOOGLE_CALENDAR_REDIRECT_URI?.trim();
  return Boolean(id && secret && redirect);
}

export function getGoogleConfig(): {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
} | null {
  if (!isGoogleConfigured()) return null;
  return {
    clientId: process.env.GOOGLE_CLIENT_ID!.trim(),
    clientSecret: process.env.GOOGLE_CLIENT_SECRET!.trim(),
    redirectUri: process.env.GOOGLE_CALENDAR_REDIRECT_URI!.trim(),
  };
}

export function getDoctorCalendarStatus(doctorId: string): CalendarStatus {
  return getCalendarStatus(doctorId);
}

/**
 * Build Google OAuth URL, or fake-connect when USE_FAKE_DATA and credentials missing.
 */
export function buildConnectUrl(doctorId: string): {
  ok: true;
  url: string;
  fake?: boolean;
} | {
  ok: false;
  code: "GOOGLE_NOT_CONFIGURED" | "DOCTOR_NOT_FOUND";
  error: string;
  status: number;
} {
  const doc = getDoctor(doctorId);
  if (!doc) {
    return {
      ok: false,
      code: "DOCTOR_NOT_FOUND",
      error: "Doctor not found",
      status: 404,
    };
  }

  const cfg = getGoogleConfig();
  if (!cfg) {
    if (isFakeDataEnabled()) {
      // Demo mode: simulate connected calendar without Google Cloud credentials.
      setCalendarConnection({
        doctorId,
        refreshToken: "fake-refresh-token",
        email: doc.email ?? `${doctorId}@fake.calendar`,
        connectedAt: new Date().toISOString(),
        fake: true,
      });
      const frontend = getPrimaryFrontendUrl().replace(/\/$/, "");
      return {
        ok: true,
        url: `${frontend}/doctor?calendar=connected`,
        fake: true,
      };
    }
    return {
      ok: false,
      code: "GOOGLE_NOT_CONFIGURED",
      error:
        "Google Calendar no está configurado. Define GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET y GOOGLE_CALENDAR_REDIRECT_URI.",
      status: 503,
    };
  }

  const state = createOAuthState(doctorId);
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: "code",
    scope: SCOPES,
    access_type: "offline",
    prompt: "consent",
    state,
  });
  return { ok: true, url: `${GOOGLE_AUTH_URL}?${params.toString()}` };
}

export type TokenExchangeResult = {
  accessToken: string;
  refreshToken: string;
  expiresIn?: number;
};

/**
 * Exchange authorization code for tokens. Never logs token values.
 */
export async function exchangeCodeForTokens(
  code: string
): Promise<TokenExchangeResult> {
  const cfg = getGoogleConfig();
  if (!cfg) {
    throw Object.assign(new Error("Google not configured"), {
      code: "GOOGLE_NOT_CONFIGURED",
    });
  }

  const body = new URLSearchParams({
    code,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: cfg.redirectUri,
    grant_type: "authorization_code",
  });

  const res = await httpClient.fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  if (!res.ok) {
    throw Object.assign(new Error("Token exchange failed"), {
      code: "TOKEN_EXCHANGE_FAILED",
      status: res.status,
    });
  }

  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
  };

  if (!data.access_token) {
    throw Object.assign(new Error("No access_token in response"), {
      code: "TOKEN_EXCHANGE_FAILED",
    });
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? "",
    expiresIn: data.expires_in,
  };
}

export async function fetchGoogleEmail(accessToken: string): Promise<string> {
  const res = await httpClient.fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    return "unknown@google";
  }
  const data = (await res.json()) as { email?: string };
  return data.email?.trim() || "unknown@google";
}

export async function refreshAccessToken(
  refreshToken: string
): Promise<string> {
  const cfg = getGoogleConfig();
  if (!cfg) {
    throw Object.assign(new Error("Google not configured"), {
      code: "GOOGLE_NOT_CONFIGURED",
    });
  }

  const body = new URLSearchParams({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  const res = await httpClient.fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });

  if (!res.ok) {
    throw Object.assign(new Error("Refresh token failed"), {
      code: "TOKEN_REFRESH_FAILED",
      status: res.status,
    });
  }

  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) {
    throw Object.assign(new Error("No access_token from refresh"), {
      code: "TOKEN_REFRESH_FAILED",
    });
  }
  return data.access_token;
}

export type CreateEventInput = {
  summary: string;
  description?: string;
  startIso: string;
  endIso: string;
};

export type CreateEventResult = {
  id: string;
  htmlLink?: string;
  fake?: boolean;
};

/**
 * Create a calendar event on the doctor's primary calendar.
 * Injectable via setGoogleHttpClient for tests.
 */
export async function createCalendarEvent(
  accessToken: string,
  input: CreateEventInput
): Promise<CreateEventResult> {
  const res = await httpClient.fetch(GOOGLE_EVENTS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      summary: input.summary,
      description: input.description ?? "",
      start: { dateTime: input.startIso },
      end: { dateTime: input.endIso },
    }),
  });

  if (!res.ok) {
    throw Object.assign(new Error("Create event failed"), {
      code: "CREATE_EVENT_FAILED",
      status: res.status,
    });
  }

  const data = (await res.json()) as { id?: string; htmlLink?: string };
  return {
    id: data.id ?? "unknown",
    htmlLink: data.htmlLink,
  };
}

export async function revokeGoogleToken(token: string): Promise<void> {
  if (!token || token.startsWith("fake-")) return;
  try {
    await httpClient.fetch(
      `${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(token)}`,
      { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" } }
    );
  } catch {
    /* best-effort revoke */
  }
}

export function saveConnectionFromOAuth(
  doctorId: string,
  refreshToken: string,
  email: string
): CalendarConnection {
  const conn: CalendarConnection = {
    doctorId,
    refreshToken,
    email,
    connectedAt: new Date().toISOString(),
    fake: false,
  };
  setCalendarConnection(conn);
  return conn;
}

export async function disconnectCalendar(doctorId: string): Promise<CalendarStatus> {
  const existing = getCalendarConnection(doctorId);
  if (existing?.refreshToken) {
    await revokeGoogleToken(existing.refreshToken);
  }
  clearCalendarConnection(doctorId);
  return { connected: false };
}

/**
 * After a successful patient booking: create a Google Calendar event if connected.
 * Failures are swallowed so booking always succeeds.
 */
export async function maybeCreateEventForBooking(
  booking: Booking
): Promise<CreateEventResult | null> {
  const conn = getCalendarConnection(booking.doctorId);
  if (!conn) return null;

  const doc = getDoctor(booking.doctorId);
  const summary = `Cita: ${booking.patientName}`;
  const descriptionParts = [
    `Paciente: ${booking.patientName}`,
    booking.phone ? `Teléfono: ${booking.phone}` : null,
    booking.email ? `Correo: ${booking.email}` : null,
    doc ? `Médico: ${doc.name}` : null,
    `Reserva: ${booking.id}`,
  ].filter(Boolean);

  if (conn.fake || conn.refreshToken.startsWith("fake-")) {
    return {
      id: `fake-event-${booking.id}`,
      fake: true,
    };
  }

  try {
    const accessToken = await refreshAccessToken(conn.refreshToken);
    return await createCalendarEvent(accessToken, {
      summary,
      description: descriptionParts.join("\n"),
      startIso: booking.start,
      endIso: booking.end,
    });
  } catch {
    // Do not fail the booking if Google is down or token revoked.
    return null;
  }
}

/** In-memory log of fake/real events created (tests). */
export const createdEventLog: Array<{
  doctorId: string;
  bookingId: string;
  eventId: string;
  fake?: boolean;
}> = [];

export async function syncBookingToCalendar(
  booking: Booking
): Promise<CreateEventResult | null> {
  const result = await maybeCreateEventForBooking(booking);
  if (result) {
    createdEventLog.push({
      doctorId: booking.doctorId,
      bookingId: booking.id,
      eventId: result.id,
      fake: result.fake,
    });
  }
  return result;
}

export function clearCreatedEventLog(): void {
  createdEventLog.length = 0;
}
