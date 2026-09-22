/**
 * Server-only Google Calendar connection store (fake / in-memory).
 * Refresh tokens must never be returned to the frontend.
 */

import { randomBytes } from "crypto";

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

/** OAuth CSRF state → { doctorId, expiresAt } */
const oauthStates = new Map<string, { doctorId: string; expiresAt: number }>();

const STATE_TTL_MS = 10 * 60 * 1000;

export function getCalendarConnection(
  doctorId: string
): CalendarConnection | undefined {
  return connections.get(doctorId);
}

export function setCalendarConnection(conn: CalendarConnection): void {
  connections.set(conn.doctorId, conn);
}

export function clearCalendarConnection(doctorId: string): boolean {
  return connections.delete(doctorId);
}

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

export function createOAuthState(doctorId: string): string {
  const state = randomBytes(24).toString("hex");
  oauthStates.set(state, {
    doctorId,
    expiresAt: Date.now() + STATE_TTL_MS,
  });
  return state;
}

export function consumeOAuthState(
  state: string
): { doctorId: string } | null {
  const entry = oauthStates.get(state);
  oauthStates.delete(state);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) return null;
  return { doctorId: entry.doctorId };
}

/** Test helper — wipe all connections/states. */
export function resetCalendarStoreForTests(): void {
  connections.clear();
  oauthStates.clear();
}
