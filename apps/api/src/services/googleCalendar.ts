/**
 * Google Calendar OAuth + event helpers.
 * Uses fetch against Google APIs (no googleapis package).
 * Tokens are never logged.
 */

import { createHash } from "node:crypto";
import {
  clearBookingEventId,
  clearCalendarConnection,
  createOAuthState,
  getBookingEventId,
  setBookingEventId,
  getCalendarConnection,
  getCalendarStatus,
  setCalendarConnection,
  type CalendarConnection,
} from "../data/calendarStore";
import { isDemoMode } from "../config/demoMode";
import { recordEvent } from "../observability/events";
import { bookings, getDoctor } from "../data/fake";
import { getDataBackend } from "../data/persistence";
import { getPrimaryFrontendUrl } from "../config/origins";
import { DR_TIME_ZONE, type Booking } from "@doctoresrd/shared";

/** Whether fake data is on (local/demo). */
function isFakeDataEnabled(): boolean {
  return (process.env.USE_FAKE_DATA ?? "true").toLowerCase() !== "false";
}

/**
 * True on any deployed build (never simulate Google there by default).
 * NODE_ENV=production is enough (InstaCloud, Docker); RAILWAY_* vars are a
 * fallback for Railway services that don't set NODE_ENV.
 */
function isDeployedEnvironment(): boolean {
  return (
    process.env.NODE_ENV === "production" ||
    Boolean(
      process.env.RAILWAY_ENVIRONMENT ||
        process.env.RAILWAY_ENVIRONMENT_NAME ||
        process.env.RAILWAY_PROJECT_ID ||
        process.env.RAILWAY_SERVICE_ID
    )
  );
}

/**
 * Simulated ("demo") Google Calendar when OAuth credentials are missing.
 *
 * Previously this was on whenever USE_FAKE_DATA=true — including production
 * on Railway — so doctors clicked "Conectar Google Calendar", saw
 * "conectado", and no event ever reached Google. Now:
 *   GOOGLE_CALENDAR_FAKE=true|false → explicit override
 *   otherwise → only local/dev (USE_FAKE_DATA and not deployed).
 */
export function isCalendarFakeMode(): boolean {
  if (isDemoMode()) return true; // demo: always the simulated calendar
  if (isGoogleConfigured()) return false;
  const override = process.env.GOOGLE_CALENDAR_FAKE?.trim().toLowerCase();
  if (override === "true" || override === "1") return true;
  if (override === "false" || override === "0") return false;
  return isFakeDataEnabled() && !isDeployedEnvironment();
}

type GoogleCalendarMode = "configured" | "fake" | "not_configured";

/** Google Calendar mode: off, fake or live. */
export function getGoogleCalendarMode(): GoogleCalendarMode {
  if (isGoogleConfigured()) return "configured";
  return isCalendarFakeMode() ? "fake" : "not_configured";
}

/** Names of missing env vars (never values). */
export function getMissingGoogleEnv(): string[] {
  return [
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "GOOGLE_CALENDAR_REDIRECT_URI",
  ].filter((k) => !process.env[k]?.trim());
}

const GOOGLE_NOT_CONFIGURED_MESSAGE =
  "Google Calendar todavía no está disponible: el servidor no tiene configuradas las credenciales de Google. Contacta al administrador de DoctoresRD.";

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

type CalendarStatus = {
  connected: boolean;
  email?: string;
  connectedAt?: string;
  /** Server has Google OAuth credentials (or demo mode is on). */
  configured?: boolean;
  /** Demo mode: no real Google events are created. */
  fake?: boolean;
};

type GoogleHttpClient = {
  fetch: typeof fetch;
};

let httpClient: GoogleHttpClient = { fetch: globalThis.fetch.bind(globalThis) };

/** Inject a mock fetch for tests. */
export function setGoogleHttpClient(client: GoogleHttpClient): void {
  httpClient = client;
}

/** Test hook: resets the HTTP client. */
export function resetGoogleHttpClient(): void {
  httpClient = { fetch: globalThis.fetch.bind(globalThis) };
}

/** Whether OAuth credentials are set. */
export function isGoogleConfigured(): boolean {
  if (isDemoMode()) return false;
  const id = process.env.GOOGLE_CLIENT_ID?.trim();
  const secret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const redirect = process.env.GOOGLE_CALENDAR_REDIRECT_URI?.trim();
  return Boolean(id && secret && redirect);
}

/** OAuth client settings. */
function getGoogleConfig(): {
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

/** Doctor's calendar connection state. */
export function getDoctorCalendarStatus(doctorId: string): CalendarStatus {
  const mode = getGoogleCalendarMode();
  const conn = getCalendarConnection(doctorId);
  // A demo connection must not look "connected" once demo mode is off.
  if (conn?.fake && mode !== "fake") {
    clearCalendarConnection(doctorId);
  }
  return {
    ...getCalendarStatus(doctorId),
    configured: mode !== "not_configured",
    fake: mode === "fake",
  };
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
    if (isCalendarFakeMode()) {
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
      error: GOOGLE_NOT_CONFIGURED_MESSAGE,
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
    include_granted_scopes: "true",
    prompt: "consent",
    state,
  });
  return { ok: true, url: `${GOOGLE_AUTH_URL}?${params.toString()}` };
}

type TokenExchangeResult = {
  accessToken: string;
  refreshToken: string;
  expiresIn?: number;
  /** Space-separated scopes actually granted (Google granular consent). */
  scope?: string;
};

const CALENDAR_EVENTS_SCOPE =
  "https://www.googleapis.com/auth/calendar.events";

/** Google lets users untick the Calendar checkbox on the consent screen. */
export function hasCalendarScope(scope: string | undefined): boolean {
  if (scope === undefined) return true; // older responses omit scope
  return scope
    .split(/\s+/)
    .some(
      (s) =>
        s === CALENDAR_EVENTS_SCOPE ||
        s === "https://www.googleapis.com/auth/calendar"
    );
}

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
    scope?: string;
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
    scope: data.scope,
  };
}

/** Email of the Google account. */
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

/** New access token from the refresh token. */
async function refreshAccessToken(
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
    let googleError = "";
    try {
      googleError = ((await res.json()) as { error?: string }).error ?? "";
    } catch {
      /* ignore */
    }
    throw Object.assign(new Error("Refresh token failed"), {
      code: "TOKEN_REFRESH_FAILED",
      status: res.status,
      googleError,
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

type CreateEventInput = {
  eventId?: string;
  bookingId?: string;
  summary: string;
  description?: string;
  location?: string;
  startIso: string;
  endIso: string;
};

/**
 * Doctors are in the Dominican Republic (UTC-4, no DST). Event start/end are
 * the booking's real UTC instants (e.g. 13:00Z), which Google shows as
 * 9:00 a. m. in this zone.
 */
export const CALENDAR_TIME_ZONE = DR_TIME_ZONE;

type CreateEventResult = {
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
      ...(input.eventId ? { id: input.eventId, extendedProperties: { private: { drdBooking: input.bookingId } } } : {}),
      summary: input.summary,
      description: input.description ?? "",
      ...(input.location ? { location: input.location } : {}),
      start: { dateTime: input.startIso, timeZone: CALENDAR_TIME_ZONE },
      end: { dateTime: input.endIso, timeZone: CALENDAR_TIME_ZONE },
    }),
  });

  if (res.status === 409 && input.eventId && input.bookingId) {
    // An insert may have committed before the response/local save was lost.
    const existing = await httpClient.fetch(`${GOOGLE_EVENTS_URL}/${encodeURIComponent(input.eventId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (existing.ok) {
      const event = await existing.json() as { id?: string; htmlLink?: string; status?: string; extendedProperties?: { private?: { drdBooking?: string } } };
      if (event.id === input.eventId && event.status !== "cancelled" && event.extendedProperties?.private?.drdBooking === input.bookingId)
        return { id: event.id, htmlLink: event.htmlLink };
    }
  }
  if (!res.ok) {
    throw Object.assign(new Error("Create event failed"), {
      code: "CREATE_EVENT_FAILED",
      status: res.status,
    });
  }

  const data = (await res.json()) as { id?: string; htmlLink?: string };
  return {
    id: data.id ?? (() => { throw new Error("Calendar event missing id"); })(),
    htmlLink: data.htmlLink,
  };
}

/**
 * Delete an event from the doctor's primary calendar. 404/410 (already gone)
 * count as success. Injectable via setGoogleHttpClient for tests.
 */
async function deleteCalendarEvent(
  accessToken: string,
  eventId: string
): Promise<void> {
  const res = await httpClient.fetch(
    `${GOOGLE_EVENTS_URL}/${encodeURIComponent(eventId)}?sendUpdates=none`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    throw Object.assign(new Error("Delete event failed"), {
      code: "DELETE_EVENT_FAILED",
      status: res.status,
    });
  }
}

/** Revokes a token at Google (best effort). */
async function revokeGoogleToken(token: string): Promise<void> {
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

/** Saves the connection after OAuth. */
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

/** Disconnects and revokes the token. */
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
async function maybeCreateEventForBooking(
  booking: Booking
): Promise<CreateEventResult | null> {
  const conn = getCalendarConnection(booking.doctorId);
  if (!conn) return null;

  const doc = getDoctor(booking.doctorId);
  const loc = (
    doc as { locations?: Array<{ id: string; name?: string; address?: string; city?: string }> } | undefined
  )?.locations?.find((l) => l.id === booking.locationId);
  const location = loc
    ? [loc.name, loc.address, loc.city].filter(Boolean).join(", ")
    : undefined;
  const summary = `Cita DoctoresRD: ${booking.patientName}`;
  const descriptionParts = [
    `Paciente: ${booking.patientName}`,
    booking.phone ? `Teléfono: ${booking.phone}` : null,
    booking.email ? `Correo: ${booking.email}` : null,
    doc ? `Médico: ${doc.name}` : null,
    `Reserva: ${booking.id}`,
  ].filter(Boolean);

  if (conn.fake || conn.refreshToken.startsWith("fake-")) {
    if (!isCalendarFakeMode()) {
      // Stale demo connection (demo mode turned off): drop it.
      clearCalendarConnection(booking.doctorId);
      return null;
    }
    return {
      id: `fake-event-${booking.id}`,
      fake: true,
    };
  }

  let accessToken: string;
  try {
    accessToken = await refreshAccessToken(conn.refreshToken);
  } catch (err) {
    const e = err as { status?: number; googleError?: string; code?: string };
    recordEvent({
      type: "gcal.sync_failed",
      summary:
        e.googleError === "invalid_grant"
          ? "Google Calendar desconectado: el médico debe conectarlo de nuevo (la cita sí se guardó)"
          : "No se pudo renovar el acceso a Google Calendar (la cita sí se guardó)",
      doctorId: booking.doctorId,
      details: { bookingId: booking.id, step: "token_refresh", code: e.code ?? null, httpStatus: e.status ?? null, googleError: e.googleError ?? null },
    });
    if (e.googleError === "invalid_grant") {
      // Doctor revoked access in Google (or token expired in Testing mode):
      // show "No conectado" so they can reconnect instead of failing silently.
      clearCalendarConnection(booking.doctorId);
    }
    return null;
  }

  try {
    return await createCalendarEvent(accessToken, {
      eventId: calendarEventId(booking), bookingId: booking.id,
      summary,
      description: descriptionParts.join("\n"),
      location,
      startIso: booking.start,
      endIso: booking.end,
    });
  } catch (err) {
    // Do not fail the booking if Google is down.
    const e = err as { status?: number; code?: string };
    recordEvent({
      type: "gcal.sync_failed",
      summary: "No se pudo crear el evento en Google Calendar (la cita sí se guardó)",
      doctorId: booking.doctorId,
      details: { bookingId: booking.id, step: "create_event", code: e.code ?? null, httpStatus: e.status ?? null },
    });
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

/** Stable across retries/restarts; changes on reschedule (deleted Google IDs cannot be reused). */
export function calendarEventId(booking: Pick<Booking, "id" | "doctorId" | "slotId" | "locationId" | "start" | "end" | "calendarRevision">): string {
  return "drd" + createHash("sha256").update(JSON.stringify([booking.doctorId, booking.id, booking.slotId, booking.locationId, booking.start, booking.end, booking.calendarRevision ?? 0])).digest("hex");
}

/** Persist the booking/revision before external side effects. The event ID is
 * recoverable from that durable state even if the subsequent mapping write dies. */
async function durableCalendarState() {
  const backend = getDataBackend(), generation = backend.generation;
  if (backend.mode === "database") {
    await backend.flush();
    if (!backend.ready || backend.generation !== generation)
      throw Object.assign(new Error("Calendar state was reloaded while saving"), { code: "CALENDAR_STATE_NOT_SAVED" });
  }
  return backend;
}

/** Adds or removes a booking's calendar event. */
export async function syncBookingToCalendar(
  booking: Booking
): Promise<CreateEventResult | null> {
  const backend = await durableCalendarState();
  if (backend.mode === "database") {
    const current = bookings.find((b) => b.id === booking.id);
    if (!current || current.status === "cancelled" || calendarEventId(current) !== calendarEventId(booking)) return null;
  }
  const saved = getBookingEventId(booking.id);
  if (saved && saved.doctorId === booking.doctorId) return { id: saved.eventId, fake: saved.fake };
  const result = await maybeCreateEventForBooking(booking);
  if (result) {
    setBookingEventId(booking.id, booking.doctorId, result.id, result.fake);
    await durableCalendarState();
    createdEventLog.push({
      doctorId: booking.doctorId,
      bookingId: booking.id,
      eventId: result.id,
      fake: result.fake,
    });
    recordEvent({
      type: "gcal.sync_ok",
      summary: result.fake
        ? "Cita agregada a Google Calendar (modo demostración)"
        : "Cita agregada a Google Calendar",
      doctorId: booking.doctorId,
      details: { bookingId: booking.id, fake: Boolean(result.fake) },
    });
  }
  return result;
}

/** Test hook: clears the fake event log. */
export function clearCreatedEventLog(): void {
  createdEventLog.length = 0;
}

type CalendarRemovalResult =
  | "deleted"
  | "no_event"
  | "not_connected"
  | "failed";

/**
 * After a doctor cancels: delete the Google Calendar event created for the
 * booking, if any. Never throws — cancellation succeeds regardless.
 */
export async function removeCalendarEventForBooking(
  booking: Pick<Booking, "id" | "doctorId">
): Promise<CalendarRemovalResult> {
  const record = getBookingEventId(booking.id);
  if (!record) return "no_event";
  const conn = getCalendarConnection(booking.doctorId);
  if (!conn) return "not_connected";

  try {
    await durableCalendarState();
    if (record.fake || conn.fake || conn.refreshToken.startsWith("fake-")) {
      clearBookingEventId(booking.id);
      await durableCalendarState();
      return "deleted";
    }
    const accessToken = await refreshAccessToken(conn.refreshToken);
    await deleteCalendarEvent(accessToken, record.eventId);
    clearBookingEventId(booking.id);
    await durableCalendarState();
    recordEvent({
      type: "gcal.sync_ok",
      summary: "Evento de la cita cancelada borrado de Google Calendar",
      doctorId: booking.doctorId,
      details: { bookingId: booking.id },
    });
    return "deleted";
  } catch (err) {
    const e = err as { status?: number; code?: string; googleError?: string };
    recordEvent({
      type: "gcal.sync_failed",
      summary: "No se pudo borrar el evento de Google Calendar de una cita cancelada",
      doctorId: booking.doctorId,
      details: { bookingId: booking.id, step: "delete_event", code: e.code ?? null, httpStatus: e.status ?? null, googleError: e.googleError ?? null },
    });
    if (e.googleError === "invalid_grant") {
      clearCalendarConnection(booking.doctorId);
    }
    return "failed";
  }
}
