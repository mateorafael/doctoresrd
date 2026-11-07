import { calendarEventId, createCalendarEvent } from "../services/googleCalendar";
import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach } from "node:test";
import type { Booking, SlotRecord } from "@doctoresrd/shared";
import {
  resetCalendarStoreForTests,
  createOAuthState,
  consumeOAuthState,
  setCalendarConnection,
  getCalendarStatus,
} from "../data/calendarStore";
import {
  buildConnectUrl,
  clearCreatedEventLog,
  createdEventLog,
  disconnectCalendar,
  getDoctorCalendarStatus,
  getGoogleCalendarMode,
  hasCalendarScope,
  isCalendarFakeMode,
  resetGoogleHttpClient,
  setGoogleHttpClient,
  syncBookingToCalendar,
} from "../services/googleCalendar";
import { createBooking, type BookingStore } from "../services/bookingService";
import { requireDoctorAuth, signToken } from "../middleware/auth";
import type { Request, Response, NextFunction } from "express";
import { googleCalendarCallbackHandler } from "../routes/calendar";

function memoryStore(initial: SlotRecord[]): BookingStore & {
  slots: Map<string, SlotRecord>;
  bookings: Booking[];
} {
  const slots = new Map(initial.map((s) => [s.id, { ...s }]));
  const bookings: Booking[] = [];
  let n = 0;
  return {
    slots,
    bookings,
    findSlot(id) {
      return slots.get(id);
    },
    markSlotBooked(id) {
      const s = slots.get(id);
      if (!s) return undefined;
      if (s.status !== "open") return s;
      const updated = { ...s, status: "booked" as const };
      slots.set(id, updated);
      return updated;
    },
    createBooking(b) {
      bookings.push(b);
      return b;
    },
    nextBookingId() {
      n += 1;
      return `book-cal-${n}`;
    },
  };
}

const openSlot: SlotRecord = {
  id: "slot-cal-1",
  doctorId: "doc-1",
  locationId: "loc-1",
  start: "2099-09-22T15:00:00.000Z",
  end: "2099-09-22T15:30:00.000Z",
  status: "open",
};

describe("Google Calendar connect / disconnect status", () => {
  const prev = {
    USE_FAKE_DATA: process.env.USE_FAKE_DATA,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    GOOGLE_CALENDAR_REDIRECT_URI: process.env.GOOGLE_CALENDAR_REDIRECT_URI,
    FRONTEND_URL: process.env.FRONTEND_URL,
    GOOGLE_CALENDAR_FAKE: process.env.GOOGLE_CALENDAR_FAKE,
    RAILWAY_ENVIRONMENT: process.env.RAILWAY_ENVIRONMENT,
    NODE_ENV: process.env.NODE_ENV,
  };

  beforeEach(() => {
    resetCalendarStoreForTests();
    clearCreatedEventLog();
    resetGoogleHttpClient();
    process.env.USE_FAKE_DATA = "true";
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.GOOGLE_CALENDAR_REDIRECT_URI;
    process.env.FRONTEND_URL = "http://localhost:5173";
    delete process.env.GOOGLE_CALENDAR_FAKE;
    delete process.env.RAILWAY_ENVIRONMENT;
    delete process.env.NODE_ENV;
  });

  afterEach(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetCalendarStoreForTests();
    resetGoogleHttpClient();
  });

  it("reports disconnected by default", () => {
    const status = getDoctorCalendarStatus("doc-1");
    assert.equal(status.connected, false);
    assert.equal(status.email, undefined);
  });

  it("fake connect when credentials missing and USE_FAKE_DATA", () => {
    const result = buildConnectUrl("doc-1");
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.fake, true);
      assert.ok(result.url.includes("calendar=connected"));
    }
    const status = getDoctorCalendarStatus("doc-1");
    assert.equal(status.connected, true);
    assert.ok(status.email);
  });

  it("returns GOOGLE_NOT_CONFIGURED when fake off and no credentials", () => {
    process.env.USE_FAKE_DATA = "false";
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.GOOGLE_CALENDAR_REDIRECT_URI;
    const result = buildConnectUrl("doc-1");
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.code, "GOOGLE_NOT_CONFIGURED");
      assert.equal(result.status, 503);
    }
  });

  it("builds real Google OAuth URL when credentials are set", () => {
    process.env.GOOGLE_CLIENT_ID = "cid";
    process.env.GOOGLE_CLIENT_SECRET = "csecret";
    process.env.GOOGLE_CALENDAR_REDIRECT_URI =
      "http://localhost:3001/auth/google/callback";
    const result = buildConnectUrl("doc-1");
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.fake ?? false, false);
      assert.ok(result.url.includes("accounts.google.com"));
      assert.ok(result.url.includes("calendar.events"));
      assert.ok(result.url.includes("state="));
    }
  });

  it("disconnect clears connection", async () => {
    buildConnectUrl("doc-1");
    assert.equal(getDoctorCalendarStatus("doc-1").connected, true);
    const after = await disconnectCalendar("doc-1");
    assert.equal(after.connected, false);
    assert.equal(getCalendarStatus("doc-1").connected, false);
  });

  it("does NOT fake-connect on Railway even with USE_FAKE_DATA=true (prod bug)", () => {
    process.env.RAILWAY_ENVIRONMENT = "production";
    const result = buildConnectUrl("doc-1");
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.code, "GOOGLE_NOT_CONFIGURED");
      assert.equal(result.status, 503);
      assert.match(result.error, /Google Calendar/);
    }
    assert.equal(getDoctorCalendarStatus("doc-1").connected, false);
    assert.equal(getDoctorCalendarStatus("doc-1").configured, false);
    assert.equal(getGoogleCalendarMode(), "not_configured");
  });

  it("does NOT fake-connect when NODE_ENV=production", () => {
    process.env.NODE_ENV = "production";
    assert.equal(isCalendarFakeMode(), false);
    assert.equal(buildConnectUrl("doc-1").ok, false);
  });

  it("GOOGLE_CALENDAR_FAKE=true forces demo mode even when deployed", () => {
    process.env.RAILWAY_ENVIRONMENT = "production";
    process.env.GOOGLE_CALENDAR_FAKE = "true";
    const result = buildConnectUrl("doc-1");
    assert.equal(result.ok, true);
    const status = getDoctorCalendarStatus("doc-1");
    assert.equal(status.connected, true);
    assert.equal(status.fake, true);
  });

  it("stale demo connection is cleared once demo mode is off", () => {
    buildConnectUrl("doc-1");
    assert.equal(getDoctorCalendarStatus("doc-1").connected, true);
    process.env.RAILWAY_ENVIRONMENT = "production";
    assert.equal(getDoctorCalendarStatus("doc-1").connected, false);
  });

  it("real credentials win over fake mode; status reports configured", () => {
    process.env.GOOGLE_CLIENT_ID = "cid";
    process.env.GOOGLE_CLIENT_SECRET = "csecret";
    process.env.GOOGLE_CALENDAR_REDIRECT_URI =
      "https://api.doctoresrd.com/auth/google/callback";
    const status = getDoctorCalendarStatus("doc-1");
    assert.equal(status.configured, true);
    assert.equal(status.fake, false);
    const result = buildConnectUrl("doc-1");
    assert.equal(result.ok, true);
    if (result.ok) {
      const u = new URL(result.url);
      assert.equal(u.searchParams.get("redirect_uri"), "https://api.doctoresrd.com/auth/google/callback");
      assert.equal(u.searchParams.get("access_type"), "offline");
      assert.equal(u.searchParams.get("prompt"), "consent");
      const state = u.searchParams.get("state")!;
      assert.equal(consumeOAuthState(state)?.doctorId, "doc-1");
    }
  });

  it("OAuth state survives an API restart (signed, not in-memory)", () => {
    const state = createOAuthState("doc-7");
    resetCalendarStoreForTests(); // simulates redeploy wiping memory
    assert.equal(consumeOAuthState(state)?.doctorId, "doc-7");
  });

  it("OAuth state rejects tampered / foreign tokens", () => {
    const state = createOAuthState("doc-1");
    assert.equal(consumeOAuthState(state.slice(0, -2) + "xx"), null);
    assert.equal(consumeOAuthState("not-a-jwt"), null);
    const doctorJwt = signToken({ sub: "doc-1", role: "doctor", email: "x@y.z" });
    assert.equal(consumeOAuthState(doctorJwt), null);
  });

  it("hasCalendarScope detects unticked calendar permission", () => {
    assert.equal(hasCalendarScope("openid https://www.googleapis.com/auth/userinfo.email"), false);
    assert.equal(
      hasCalendarScope("https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/userinfo.email"),
      true
    );
    assert.equal(hasCalendarScope(undefined), true);
  });

  it("OAuth state is single-use CSRF protection", () => {
    const state = createOAuthState("doc-1");
    const first = consumeOAuthState(state);
    assert.ok(first);
    assert.equal(first!.doctorId, "doc-1");
    assert.equal(consumeOAuthState(state), null);
  });
});

describe("booking + calendar event", () => {
  beforeEach(() => {
    resetCalendarStoreForTests();
    clearCreatedEventLog();
    resetGoogleHttpClient();
    process.env.USE_FAKE_DATA = "true";
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.GOOGLE_CALENDAR_REDIRECT_URI;
  });

  afterEach(() => {
    resetCalendarStoreForTests();
    resetGoogleHttpClient();
  });

  it("creates calendar event when doctor is connected (fake)", async () => {
    setCalendarConnection({
      doctorId: "doc-1",
      refreshToken: "fake-refresh-token",
      email: "maria.fernandez@example.com",
      connectedAt: new Date().toISOString(),
      fake: true,
    });

    const store = memoryStore([{ ...openSlot, id: "slot-cal-conn" }]);
    const result = createBooking(store, {
      doctorId: "doc-1",
      slotId: "slot-cal-conn",
      patientName: "Juan Pérez",
      phone: "+18095551212",
      email: "juan@example.com",
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;

    const ev = await syncBookingToCalendar(result.booking);
    assert.ok(ev);
    assert.equal(ev!.fake, true);
    assert.equal(createdEventLog.length, 1);
    assert.equal(createdEventLog[0].bookingId, result.booking.id);
  });

  it("booking succeeds when not connected (no event)", async () => {
    const store = memoryStore([{ ...openSlot, id: "slot-cal-nocon" }]);
    const result = createBooking(store, {
      doctorId: "doc-1",
      slotId: "slot-cal-nocon",
      patientName: "Ana",
      phone: "1",
      email: "a@b.c",
    });
    assert.equal(result.ok, true);
    if (!result.ok) return;

    const ev = await syncBookingToCalendar(result.booking);
    assert.equal(ev, null);
    assert.equal(createdEventLog.length, 0);
  });

  it("creates real Google event via mocked HTTP when connected", async () => {
    setCalendarConnection({
      doctorId: "doc-1",
      refreshToken: "real-refresh",
      email: "doc@gmail.com",
      connectedAt: new Date().toISOString(),
      fake: false,
    });
    process.env.GOOGLE_CLIENT_ID = "cid";
    process.env.GOOGLE_CLIENT_SECRET = "csecret";
    process.env.GOOGLE_CALENDAR_REDIRECT_URI =
      "http://localhost:3001/auth/google/callback";

    const calls: string[] = [];
    setGoogleHttpClient({
      fetch: async (input, init) => {
        const url = String(input);
        calls.push(url);
        if (url.includes("oauth2.googleapis.com/token")) {
          return new Response(
            JSON.stringify({ access_token: "access-xyz", expires_in: 3600 }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.includes("calendar/v3/calendars/primary/events")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            summary?: string;
          };
          assert.ok(body.summary?.includes("Juan"));
          return new Response(
            JSON.stringify({
              id: "gcal-event-1",
              htmlLink: "https://calendar.google.com/event?eid=1",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response("not found", { status: 404 });
      },
    });

    const booking: Booking = {
      id: "book-mock-1",
      doctorId: "doc-1",
      locationId: "loc-1",
      slotId: "slot-x",
      patientName: "Juan",
      phone: "+1809",
      email: "j@e.com",
      status: "confirmed",
      start: "2026-09-22T15:00:00.000Z",
      end: "2026-09-22T15:30:00.000Z",
      createdAt: new Date().toISOString(),
    };

    const ev = await syncBookingToCalendar(booking);
    assert.ok(ev);
    assert.equal(ev!.id, "gcal-event-1");
    assert.ok(calls.some((u) => u.includes("/token")));
    assert.ok(calls.some((u) => u.includes("/events")));
  });
});

describe("calendar routes require doctor auth", () => {
  it("rejects missing Bearer token", () => {
    const req = { headers: {} } as Request;
    let statusCode = 0;
    let body: unknown;
    const res = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: unknown) {
        body = payload;
        return this;
      },
    } as unknown as Response;
    let nextCalled = false;
    requireDoctorAuth(req, res, (() => {
      nextCalled = true;
    }) as NextFunction);
    assert.equal(nextCalled, false);
    assert.equal(statusCode, 401);
    assert.equal((body as { code?: string }).code, "UNAUTHORIZED");
  });

  it("accepts valid doctor JWT", () => {
    const token = signToken({
      sub: "doc-1",
      role: "doctor",
      email: "maria.fernandez@example.com",
    });
    const req = {
      headers: { authorization: `Bearer ${token}` },
    } as Request;
    let nextCalled = false;
    const res = {
      status() {
        return this;
      },
      json() {
        return this;
      },
    } as unknown as Response;
    requireDoctorAuth(req, res, (() => {
      nextCalled = true;
    }) as NextFunction);
    assert.equal(nextCalled, true);
    assert.equal(req.auth?.sub, "doc-1");
    assert.equal(req.auth?.role, "doctor");
  });

  it("rejects admin token on doctor calendar routes", () => {
    const token = signToken({
      sub: "admin-1",
      role: "admin",
      email: "admin@example.com",
    });
    const req = {
      headers: { authorization: `Bearer ${token}` },
    } as Request;
    let statusCode = 0;
    const res = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json() {
        return this;
      },
    } as unknown as Response;
    let nextCalled = false;
    requireDoctorAuth(req, res, (() => {
      nextCalled = true;
    }) as NextFunction);
    assert.equal(nextCalled, false);
    assert.equal(statusCode, 403);
  });
});

describe("OAuth callback + token lifecycle", () => {
  const envKeys = [
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "GOOGLE_CALENDAR_REDIRECT_URI",
    "FRONTEND_URL",
  ] as const;
  const prev: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const k of envKeys) prev[k] = process.env[k];
    resetCalendarStoreForTests();
    resetGoogleHttpClient();
    process.env.GOOGLE_CLIENT_ID = "cid";
    process.env.GOOGLE_CLIENT_SECRET = "csecret";
    process.env.GOOGLE_CALENDAR_REDIRECT_URI =
      "https://api.doctoresrd.com/auth/google/callback";
    process.env.FRONTEND_URL = "https://www.doctoresrd.com";
  });

  afterEach(() => {
    for (const k of envKeys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
    resetCalendarStoreForTests();
    resetGoogleHttpClient();
  });

  async function runCallback(query: Record<string, string>): Promise<string> {
    let location = "";
    const req = { query } as unknown as Request;
    const res = {
      redirect(url: string) {
        location = url;
      },
    } as unknown as Response;
    await googleCalendarCallbackHandler(req, res);
    return location;
  }

  function mockGoogle(tokenBody: Record<string, unknown>): void {
    setGoogleHttpClient({
      fetch: async (input) => {
        const url = String(input);
        if (url.includes("/token")) {
          return new Response(JSON.stringify(tokenBody), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (url.includes("userinfo")) {
          return new Response(JSON.stringify({ email: "dra@gmail.com" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response("nf", { status: 404 });
      },
    });
  }

  it("success stores connection and redirects to www /doctor", async () => {
    mockGoogle({
      access_token: "a",
      refresh_token: "r",
      scope: "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/userinfo.email",
    });
    const loc = await runCallback({ code: "c", state: createOAuthState("doc-1") });
    assert.equal(loc, "https://www.doctoresrd.com/doctor?calendar=connected");
    const status = getDoctorCalendarStatus("doc-1");
    assert.equal(status.connected, true);
    assert.equal(status.email, "dra@gmail.com");
    assert.equal((status as Record<string, unknown>).refreshToken, undefined);
  });

  it("scope_denied when user unticks Calendar permission", async () => {
    mockGoogle({
      access_token: "a",
      refresh_token: "r",
      scope: "https://www.googleapis.com/auth/userinfo.email",
    });
    const loc = await runCallback({ code: "c", state: createOAuthState("doc-1") });
    assert.match(loc, /calendar=error&reason=scope_denied$/);
    assert.equal(getDoctorCalendarStatus("doc-1").connected, false);
  });

  it("access_denied from Google is forwarded", async () => {
    const loc = await runCallback({ error: "access_denied" });
    assert.match(loc, /reason=access_denied$/);
  });

  it("not_configured when credentials missing", async () => {
    delete process.env.GOOGLE_CLIENT_SECRET;
    const loc = await runCallback({ code: "c", state: createOAuthState("doc-1") });
    assert.match(loc, /reason=not_configured$/);
  });

  it("revoked refresh token (invalid_grant) disconnects doctor", async () => {
    setCalendarConnection({
      doctorId: "doc-1",
      refreshToken: "revoked",
      email: "dra@gmail.com",
      connectedAt: new Date().toISOString(),
      fake: false,
    });
    setGoogleHttpClient({
      fetch: async () =>
        new Response(JSON.stringify({ error: "invalid_grant" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        }),
    });
    const ev = await syncBookingToCalendar({
      id: "b1",
      doctorId: "doc-1",
      locationId: "loc-1",
      slotId: "s",
      patientName: "Ana",
      phone: "1",
      email: "a@b.c",
      status: "confirmed",
      start: "2026-09-22T15:00:00.000Z",
      end: "2026-09-22T15:30:00.000Z",
      createdAt: new Date().toISOString(),
    });
    assert.equal(ev, null);
    assert.equal(getDoctorCalendarStatus("doc-1").connected, false);
  });
});

describe("calendar retry identity", () => {
  it("reuses a deterministic ID after an accepted insert loses its response", async () => {
    const booking = { id: "retry-booking", doctorId: "d1", slotId: "s1", locationId: "l1", start: "2026-11-07T13:00:00Z", end: "2026-11-07T14:00:00Z" };
    const id = calendarEventId(booking);
    assert.match(id, /^[a-v0-9]{5,1024}$/);
    assert.notEqual(calendarEventId({ ...booking, slotId: "s2" }), id);
    assert.notEqual(calendarEventId({ ...booking, calendarRevision: 1 }), id, "returning to a previous slot cannot reuse a deleted event id");
    let inserts = 0;
    setGoogleHttpClient({ fetch: async (_url, init) => {
      if (init?.method === "POST") { inserts++; assert.equal(JSON.parse(String(init.body)).id, id); return new Response("", { status: 409 }); }
      return new Response(JSON.stringify({ id, extendedProperties: { private: { drdBooking: booking.id } } }), { status: 200 });
    } });
    try {
      const input = { eventId: id, bookingId: booking.id, summary: "Cita", startIso: booking.start, endIso: booking.end };
      assert.equal((await createCalendarEvent("fixture", input)).id, id);
      assert.equal((await createCalendarEvent("fixture", input)).id, id);
      assert.equal(inserts, 2); // Both requests target ONE provider resource, never random new IDs.
    } finally { resetGoogleHttpClient(); }
  });
});
