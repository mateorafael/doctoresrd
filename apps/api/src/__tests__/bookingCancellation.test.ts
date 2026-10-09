import assert from "node:assert/strict";
import { resetEventsForTests } from "../observability/events";
import { describe, it, beforeEach, afterEach } from "node:test";
import type { Server } from "node:http";
import express from "express";
import type { Booking } from "@doctoresrd/shared";
import { bookings } from "../data/fake";
import {
  ensureSlotsForQuery,
  fakeBookingStore,
  upsertSlots,
} from "../data/slotStore";
import { createBooking } from "../services/bookingService";
import { signToken } from "../middleware/auth";
import { bookingCancelRouter } from "../routes/bookingCancel";
import {
  buildCancellationEmail,
  formatAppointmentDateEs,
  formatAppointmentTimeEs,
} from "../services/bookingEmails";
import {
  RESEND_API_URL,
  resetMailHttpClient,
  sendMail,
  setMailHttpClient,
} from "../services/mail";
import {
  getBookingEventId,
  resetCalendarStoreForTests,
  setCalendarConnection,
} from "../data/calendarStore";
import {
  resetGoogleHttpClient,
  setGoogleHttpClient,
  syncBookingToCalendar,
} from "../services/googleCalendar";

const DAY = 24 * 60 * 60 * 1000;
let counter = 0;

/** Create an open future slot for doc-1 @ loc-1 and book it (fake store). */
function makeBooking(daysAhead = 3): Booking {
  counter += 1;
  const start = new Date(Date.now() + daysAhead * DAY);
  start.setUTCHours(15, 0, 0, 0); // 11:00 a. m. in Santo Domingo (UTC-4)
  start.setUTCMinutes(counter % 2 === 0 ? 30 : 0);
  const end = new Date(start.getTime() + 30 * 60 * 1000);
  const slotId = `slot-cancel-test-${counter}-${start.getTime()}`;
  upsertSlots([
    {
      id: slotId,
      doctorId: "doc-1",
      locationId: "loc-1",
      start: start.toISOString(),
      end: end.toISOString(),
      status: "open",
    },
  ]);
  const result = createBooking(fakeBookingStore, {
    doctorId: "doc-1",
    slotId,
    patientName: "Pedro Paciente",
    phone: "+1-809-555-7777",
    email: "pedro.paciente@example.com",
  });
  assert.equal(result.ok, true);
  if (!result.ok) throw new Error("booking failed");
  return result.booking;
}

function tokenFor(doctorId: string): string {
  return signToken({ sub: doctorId, role: "doctor", email: `${doctorId}@example.com` });
}

async function withApp(run: (base: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use("/doctors", bookingCancelRouter);
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  try {
    await run(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function cancel(
  base: string,
  bookingId: string,
  token: string | null,
  body: Record<string, unknown> = {}
): Promise<{ status: number; json: any }> {
  const res = await fetch(`${base}/doctors/me/bookings/${bookingId}/cancel`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

type Captured = { url: string; init: RequestInit };

function mockResend(status = 200): Captured[] {
  const calls: Captured[] = [];
  setMailHttpClient({
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify(status === 200 ? { id: "email-123" } : { name: "validation_error" }), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch,
  });
  return calls;
}

const envKeys = ["RESEND_API_KEY", "MAIL_FROM", "MAIL_REPLY_TO", "FRONTEND_URL", "USE_FAKE_DATA",
  "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_CALENDAR_REDIRECT_URI", "GOOGLE_CALENDAR_FAKE",
  "RAILWAY_ENVIRONMENT", "NODE_ENV"] as const;
const prevEnv: Record<string, string | undefined> = {};
for (const k of envKeys) prevEnv[k] = process.env[k];

function configureMail(): void {
  process.env.RESEND_API_KEY = "re_test_key";
  process.env.MAIL_FROM = "DoctoresRD <citas@doctoresrd.com>";
}

describe("doctor cancels a booking", () => {
  beforeEach(() => {
    delete process.env.RESEND_API_KEY;
    delete process.env.MAIL_FROM;
    delete process.env.MAIL_REPLY_TO;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.GOOGLE_CALENDAR_REDIRECT_URI;
    delete process.env.GOOGLE_CALENDAR_FAKE;
    delete process.env.RAILWAY_ENVIRONMENT;
    delete process.env.NODE_ENV;
    process.env.USE_FAKE_DATA = "true";
    process.env.FRONTEND_URL = "https://www.doctoresrd.com";
    resetMailHttpClient();
    resetGoogleHttpClient();
    resetCalendarStoreForTests();
  });

  afterEach(() => {
    for (const k of envKeys) {
      if (prevEnv[k] === undefined) delete process.env[k];
      else process.env[k] = prevEnv[k];
    }
    resetMailHttpClient();
    resetGoogleHttpClient();
    resetCalendarStoreForTests();
  });

  it("owner can cancel: booking kept with status cancelled + reason", async () => {
    configureMail();
    mockResend();
    const b = makeBooking();
    await withApp(async (base) => {
      const { status, json } = await cancel(base, b.id, tokenFor("doc-1"), {
        reason: "  Tengo una emergencia en el hospital.  ",
      });
      assert.equal(status, 200);
      assert.equal(json.booking.id, b.id);
      assert.equal(json.booking.status, "cancelled");
      assert.equal(json.booking.cancellationReason, "Tengo una emergencia en el hospital.");
      assert.ok(json.booking.cancelledAt);
      assert.equal(json.emailSent, true);
      assert.equal(json.emailError, undefined);
    });
    const stored = bookings.find((x) => x.id === b.id);
    assert.ok(stored, "booking must not be deleted");
    assert.equal(stored!.status, "cancelled");
  });

  it("frees the slot so it is bookable again", async () => {
    const b = makeBooking();
    const from = new Date(new Date(b.start).getTime() - 60_000).toISOString();
    const to = new Date(new Date(b.end).getTime() + 60_000).toISOString();
    let open = await ensureSlotsForQuery("doc-1", "loc-1", from, to);
    assert.ok(!open.some((s) => s.id === b.slotId), "slot should be booked before cancel");

    await withApp(async (base) => {
      const { status } = await cancel(base, b.id, tokenFor("doc-1"));
      assert.equal(status, 200);
    });

    assert.equal(fakeBookingStore.findSlot(b.slotId)?.status, "open");
    open = await ensureSlotsForQuery("doc-1", "loc-1", from, to);
    const slot = open.find((s) => s.id === b.slotId);
    assert.ok(slot, "freed slot is listed publicly");
    assert.equal(slot!.available, true);

    const again = createBooking(fakeBookingStore, {
      doctorId: "doc-1",
      slotId: b.slotId,
      patientName: "Otra Persona",
      phone: "809-555-0000",
      email: "otra@example.com",
    });
    assert.equal(again.ok, true);
  });

  it("non-owner doctor gets 403 and nothing changes", async () => {
    const b = makeBooking();
    const calls = mockResend();
    configureMail();
    await withApp(async (base) => {
      const { status, json } = await cancel(base, b.id, tokenFor("doc-2"), { reason: "x" });
      assert.equal(status, 403);
      assert.equal(json.code, "FORBIDDEN");
    });
    assert.equal(bookings.find((x) => x.id === b.id)!.status, "confirmed");
    assert.equal(fakeBookingStore.findSlot(b.slotId)?.status, "booked");
    assert.equal(calls.length, 0, "no email to the patient on a rejected cancel");
  });

  it("401 without token, 404 unknown booking, 409 already cancelled, 409 past booking", async () => {
    const b = makeBooking();
    await withApp(async (base) => {
      assert.equal((await cancel(base, b.id, null)).status, 401);
      const nf = await cancel(base, "book-does-not-exist", tokenFor("doc-1"));
      assert.equal(nf.status, 404);
      assert.equal(nf.json.code, "BOOKING_NOT_FOUND");
      assert.equal((await cancel(base, b.id, tokenFor("doc-1"))).status, 200);
      const again = await cancel(base, b.id, tokenFor("doc-1"));
      assert.equal(again.status, 409);
      assert.equal(again.json.code, "ALREADY_CANCELLED");
      // Seed book-1 is completed and in the past.
      const past = await cancel(base, "book-1", tokenFor("doc-1"));
      assert.equal(past.status, 409);
      assert.equal(past.json.code, "BOOKING_NOT_CANCELLABLE");
    });
  });

  it("sends the patient a Spanish email with doctor, DR date/time (12h), location and reason", async () => {
    configureMail();
    const calls = mockResend();
    const b = makeBooking();
    await withApp(async (base) => {
      const { status, json } = await cancel(base, b.id, tokenFor("doc-1"), {
        reason: "Estaré fuera del país <esa semana>.",
      });
      assert.equal(status, 200);
      assert.equal(json.emailSent, true);
    });

    assert.equal(calls.length, 1);
    const call = calls[0];
    assert.equal(call.url, RESEND_API_URL);
    assert.equal(call.init.method, "POST");
    const headers = call.init.headers as Record<string, string>;
    assert.equal(headers.Authorization, "Bearer re_test_key");
    const body = JSON.parse(String(call.init.body));
    assert.equal(body.from, "DoctoresRD <citas@doctoresrd.com>");
    assert.deepEqual(body.to, ["pedro.paciente@example.com"]);
    assert.match(body.subject, /Dra\. María Fernández/);
    assert.match(body.subject, /cancelada/);

    const date = formatAppointmentDateEs(b.start);
    const time = formatAppointmentTimeEs(b.start);
    assert.match(time, /^11:(00|30) a\. m\.$/);
    assert.ok(body.text.includes("Hola, Pedro Paciente:"), "vocative comma, same greeting as the other emails (QA copy review)");
    assert.ok(body.text.includes(`Fecha: ${date}`));
    assert.ok(body.text.includes(`Hora: ${time} (hora de República Dominicana)`));
    assert.ok(body.text.includes("Lugar: Clínica del Corazón, Av. Winston Churchill 1099, Santo Domingo"));
    assert.ok(body.text.includes("Mensaje del médico: Estaré fuera del país <esa semana>."));
    assert.ok(body.text.includes("https://www.doctoresrd.com/doctors/doc-1"));
    assert.ok(body.html.includes("Estaré fuera del país &lt;esa semana&gt;."), "reason is HTML-escaped");
    assert.ok(!body.html.includes("<esa semana>"));
  });

  it("missing email config: cancellation still works, emailSent=false (not_configured)", async () => {
    const calls = mockResend();
    const b = makeBooking();
    const events = resetEventsForTests();
    await withApp(async (base) => {
      const { status, json } = await cancel(base, b.id, tokenFor("doc-1"));
      assert.equal(status, 200);
      assert.equal(json.booking.status, "cancelled");
      assert.equal(json.emailSent, false);
      assert.equal(json.emailError, "not_configured");
    });
    assert.equal(calls.length, 0, "no HTTP call when not configured");
    assert.equal(fakeBookingStore.findSlot(b.slotId)?.status, "open");
    // Step 14: the skip is recorded in the Registro (and the structured log), without the patient email.
    const skipped = events.all().find((e) => e.type === "mail.skipped_unconfigured");
    assert.ok(skipped, "mail.skipped_unconfigured recorded");
    const log = JSON.stringify(events.all());
    assert.match(log, /RESEND_API_KEY/);
    assert.ok(!log.includes("pedro.paciente@example.com"), "no patient email in the Registro");
    assert.ok(events.all().some((e) => e.type === "booking.cancelled" && e.doctorId === "doc-1"));
  });

  it("provider error: emailSent=false (send_failed), cancellation still succeeds", async () => {
    configureMail();
    mockResend(500);
    const b = makeBooking();
    const origWarn = console.warn;
    console.warn = () => undefined;
    try {
      await withApp(async (base) => {
        const { status, json } = await cancel(base, b.id, tokenFor("doc-1"));
        assert.equal(status, 200);
        assert.equal(json.booking.status, "cancelled");
        assert.equal(json.emailSent, false);
        assert.equal(json.emailError, "send_failed");
      });
    } finally {
      console.warn = origWarn;
    }
  });

  it("no calendar connected: skips gracefully", async () => {
    const b = makeBooking();
    await withApp(async (base) => {
      const { status, json } = await cancel(base, b.id, tokenFor("doc-1"));
      assert.equal(status, 200);
      assert.equal(json.calendar, "no_event");
    });
  });

  it("deletes the Google Calendar event created for the booking", async () => {
    process.env.GOOGLE_CLIENT_ID = "cid";
    process.env.GOOGLE_CLIENT_SECRET = "csecret";
    process.env.GOOGLE_CALENDAR_REDIRECT_URI = "https://api.doctoresrd.com/auth/google/callback";
    setCalendarConnection({
      doctorId: "doc-1",
      refreshToken: "real-refresh",
      email: "maria@gmail.com",
      connectedAt: new Date().toISOString(),
      fake: false,
    });
    const googleCalls: Array<{ url: string; method: string }> = [];
    setGoogleHttpClient({
      fetch: (async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        const method = init?.method ?? "GET";
        googleCalls.push({ url: u, method });
        if (u.includes("oauth2.googleapis.com/token")) {
          return new Response(JSON.stringify({ access_token: "at" }), { status: 200 });
        }
        if (method === "POST") {
          return new Response(JSON.stringify({ id: "gcal-evt-1" }), { status: 200 });
        }
        return new Response(null, { status: 204 });
      }) as typeof fetch,
    });
    const b = makeBooking();
    await syncBookingToCalendar(b);
    assert.equal(getBookingEventId(b.id)?.eventId, "gcal-evt-1");

    await withApp(async (base) => {
      const { status, json } = await cancel(base, b.id, tokenFor("doc-1"));
      assert.equal(status, 200);
      assert.equal(json.calendar, "deleted");
    });
    const del = googleCalls.find((c) => c.method === "DELETE");
    assert.ok(del, "DELETE sent to Google");
    assert.match(del!.url, /\/calendars\/primary\/events\/gcal-evt-1/);
    assert.equal(getBookingEventId(b.id), undefined);
  });
});

describe("mail module + cancellation email template", () => {
  afterEach(() => {
    for (const k of envKeys) {
      if (prevEnv[k] === undefined) delete process.env[k];
      else process.env[k] = prevEnv[k];
    }
    resetMailHttpClient();
  });

  it("formats DR time zone in 12-hour clock", () => {
    // 19:30 UTC = 3:30 p. m. in Santo Domingo (UTC-4, no DST)
    assert.equal(formatAppointmentTimeEs("2026-10-06T19:30:00.000Z"), "3:30 p. m.");
    assert.equal(formatAppointmentDateEs("2026-10-06T19:30:00.000Z"), "martes, 6 de octubre de 2026");
    // 02:00 UTC on the 7th is still the 6th in DR
    assert.equal(formatAppointmentDateEs("2026-10-07T02:00:00.000Z"), "martes, 6 de octubre de 2026");
    assert.equal(formatAppointmentTimeEs("2026-10-07T02:00:00.000Z"), "10:00 p. m.");
  });

  it("omits reason/location lines when absent", () => {
    const msg = buildCancellationEmail({
      to: "a@b.co",
      patientName: "Ana",
      doctorName: "Dr. Luis Cabrera",
      start: "2026-10-06T19:30:00.000Z",
    });
    assert.ok(!msg.text.includes("Mensaje del médico"));
    assert.ok(!msg.text.includes("Lugar:"));
    assert.equal(msg.subject, "Tu cita con Dr. Luis Cabrera fue cancelada");
  });

  it("sendMail rejects invalid recipient without calling the provider", async () => {
    configureMail();
    const calls = mockResend();
    const origWarn = console.warn;
    console.warn = () => undefined;
    try {
      const r = await sendMail({ to: "not-an-email", subject: "s", text: "t" });
      assert.deepEqual(r, { sent: false, reason: "invalid_recipient" });
    } finally {
      console.warn = origWarn;
    }
    assert.equal(calls.length, 0);
  });

  it("sendMail uses MAIL_REPLY_TO when set", async () => {
    configureMail();
    process.env.MAIL_REPLY_TO = "soporte@doctoresrd.com";
    const calls = mockResend();
    const r = await sendMail({ to: "x@example.com", subject: "s", text: "t" });
    assert.equal(r.sent, true);
    assert.equal(JSON.parse(String(calls[0].init.body)).reply_to, "soporte@doctoresrd.com");
  });
});
