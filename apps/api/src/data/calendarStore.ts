/**
 * Server-only Google Calendar connection store (fake / in-memory).
 * Refresh tokens must never be returned to the frontend.
 */

import { randomBytes } from "crypto";
import jwt from "jsonwebtoken";
import { getJwtSecret } from "../middleware/auth";

/** A doctor's Google Calendar connection (tokens encrypted at rest). */
export type CalendarConnection = {
  doctorId: string;
  refreshToken: string;
  email: string;
  connectedAt: string;
  /** When true, booking creates fake events (no Google HTTP). */
  fake?: boolean;
};

/** doctorId → connection */
const connections = new Map<string, CalendarConnection>();

/**
 * OAuth CSRF state nonces already consumed (single-use). The state itself is a
 * signed, short-lived JWT so the callback still works if the API restarted
 * (Railway redeploy) or another replica handles it between connect → callback.
 */
const usedStateNonces = new Map<string, number>();

const STATE_PURPOSE = "gcal_oauth";
const STATE_TTL_MS = 10 * 60 * 1000;

/** A doctor's calendar connection, if any. */
export function getCalendarConnection(
  doctorId: string
): CalendarConnection | undefined {
  return connections.get(doctorId);
}

/** Saves a calendar connection. */
export function setCalendarConnection(conn: CalendarConnection): void {
  connections.set(conn.doctorId, conn);
}

/** Disconnects Google Calendar; true if one existed. */
export function clearCalendarConnection(doctorId: string): boolean {
  return connections.delete(doctorId);
}

/** Connection status shown in the doctor area. */
export function getCalendarStatus(doctorId: string): {
  connected: boolean;
  email?: string;
  connectedAt?: string;
} {
  const c = connections.get(doctorId);
  if (!c) return { connected: false };
  return {
    connected: true,
    email: c.email,
    connectedAt: c.connectedAt,
  };
}

/** Creates a signed, single-use OAuth state for the Google callback. */
export function createOAuthState(doctorId: string): string {
  const nonce = randomBytes(16).toString("hex");
  return jwt.sign(
    { sub: doctorId, purpose: STATE_PURPOSE, nonce },
    getJwtSecret(),
    { algorithm: "HS256", audience: STATE_PURPOSE, expiresIn: Math.floor(STATE_TTL_MS / 1000) }
  );
}

/** Forgets used OAuth nonces older than their lifetime. */
function pruneUsedNonces(now: number): void {
  for (const [nonce, exp] of usedStateNonces) {
    if (exp <= now) usedStateNonces.delete(nonce);
  }
}

/**
 * Verify signature + expiry + purpose and burn the nonce (single use).
 * Returns null for tampered, expired, reused, or foreign tokens.
 */
export function consumeOAuthState(
  state: string
): { doctorId: string } | null {
  if (!state) return null;
  let payload: { sub?: unknown; purpose?: unknown; nonce?: unknown; exp?: number };
  try {
    payload = jwt.verify(state, getJwtSecret(), {
      algorithms: ["HS256"],
      audience: STATE_PURPOSE,
    }) as typeof payload;
  } catch {
    return null;
  }
  if (
    payload.purpose !== STATE_PURPOSE ||
    typeof payload.sub !== "string" ||
    typeof payload.nonce !== "string"
  ) {
    return null;
  }
  const now = Date.now();
  pruneUsedNonces(now);
  if (usedStateNonces.has(payload.nonce)) return null;
  usedStateNonces.set(
    payload.nonce,
    payload.exp ? payload.exp * 1000 : now + STATE_TTL_MS
  );
  return { doctorId: payload.sub };
}

/** bookingId → Google Calendar event id (so a cancellation can delete it). */
const bookingEventIds = new Map<string, { doctorId: string; eventId: string; fake?: boolean }>();

/** Remembers the calendar event created for a booking. */
export function setBookingEventId(
  bookingId: string,
  doctorId: string,
  eventId: string,
  fake?: boolean
): void {
  bookingEventIds.set(bookingId, { doctorId, eventId, fake });
}

/** Calendar event id of a booking. */
export function getBookingEventId(
  bookingId: string
): { doctorId: string; eventId: string; fake?: boolean } | undefined {
  return bookingEventIds.get(bookingId);
}

/** Forgets a booking's calendar event. */
export function clearBookingEventId(bookingId: string): void {
  bookingEventIds.delete(bookingId);
}

/** Persistence hooks (DB mode). */
export function listCalendarConnections(): CalendarConnection[] {
  return [...connections.values()];
}

/** All booking → event links (persistence). */
export function listBookingEventIds(): Array<[string, { doctorId: string; eventId: string; fake?: boolean }]> {
  return [...bookingEventIds.entries()];
}

/** Replaces all calendar state (used when loading from the database). */
export function replaceCalendarState(input: {
  connections: CalendarConnection[];
  bookingEvents: Array<[string, { doctorId: string; eventId: string; fake?: boolean }]>;
}): void {
  connections.clear();
  for (const c of input.connections) connections.set(c.doctorId, c);
  bookingEventIds.clear();
  for (const [k, v] of input.bookingEvents) bookingEventIds.set(k, v);
}

/** Test helper — wipe all connections/states. */
export function resetCalendarStoreForTests(): void {
  connections.clear();
  usedStateNonces.clear();
  bookingEventIds.clear();
}
