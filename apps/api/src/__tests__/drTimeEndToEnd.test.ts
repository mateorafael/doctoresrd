/**
 * Item 18 end-to-end time-zone proof (API side). Run by `npm test` three times:
 * with the default TZ, TZ=Asia/Tokyo and TZ=America/Los_Angeles. Whatever the
 * server's zone, a doctor marking 9:00 a. m. (Dominican time) in the week
 * grid creates the instant 13:00Z; a patient books it; "Mis reservas", the
 * cancellation email, the Google Calendar event and the blocked-time conflict
 * list all show 9:00 a. m.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { Server } from "node:http";
import express from "express";
import {
  addDaysToDateKey,
  drTodayKey,
  drWallClockToIso,
  drWeekStartMonday,
  formatDrDateTime,
  formatDrTime,
  type Booking,
} from "@doctoresrd/shared";
import { doctorsRouter } from "../routes/doctors";
import { bookingsRouter } from "../routes/bookings";
import { signToken } from "../middleware/auth";
import { getDoctor } from "../data/fake";
import { resetScheduleBlocksForTests } from "../data/blockStore";
import { buildCancellationEmail } from "../services/bookingEmails";
import { resetMailHttpClient, setMailHttpClient } from "../services/mail";
import {
  CALENDAR_TIME_ZONE,
  createCalendarEvent,
  resetGoogleHttpClient,
  setGoogleHttpClient,
} from "../services/googleCalendar";

const EXPECTED_OFFSETS: Record<string, number> = {
  "Asia/Tokyo": -540,
  "America/Los_Angeles": 480, // January (PST)
};

let server: Server;
let base = "";
const token = signToken({ sub: "doc-1", role: "doctor", email: "maria.fernandez@example.com" });

async function call(method: string, path: string, body?: unknown, auth = true) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(auth ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as any };
}

describe(`9:00 a. m. everywhere (process TZ=${process.env.TZ ?? "(default)"})`, () => {
  before(async () => {
    resetScheduleBlocksForTests();
    const app = express();
    app.use(express.json());
    app.use("/doctors", doctorsRouter);
    app.use("/bookings", bookingsRouter);
    server = await new Promise((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("no address");
    base = `http://127.0.0.1:${addr.port}`;
  });
  after(async () => {
    resetScheduleBlocksForTests();
    resetMailHttpClient();
    resetGoogleHttpClient();
    delete process.env.RESEND_API_KEY;
    delete process.env.MAIL_FROM;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("really runs in the requested process time zone", () => {
    const tz = process.env.TZ;
    if (tz && tz in EXPECTED_OFFSETS) {
      assert.equal(new Date("2026-01-15T12:00:00.000Z").getTimezoneOffset(), EXPECTED_OFFSETS[tz]);
    }
  });

  it("mark 9:00 a. m. → book → Mis reservas, email, calendar, block conflicts all say 9:00 a. m.; stored 13:00Z", async () => {
    const day = addDaysToDateKey(drTodayKey(), 45);
    const weekStart = drWeekStartMonday(day);
    // What ScheduleWeekGrid sends for the 9:00 a. m. cell of `day`.
    const nineAm = drWallClockToIso(day, 9, 0);
    assert.equal(nineAm, `${day}T13:00:00.000Z`);

    // 1) Doctor marks the cell and saves the week.
    const saved = await call("PUT", "/doctors/me/availability", {
      locationId: "loc-1",
      weekStart,
      enabledStarts: [nineAm],
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.equal(saved.json.created, 1);
    assert.equal(saved.json.weekStart, `${weekStart}T04:00:00.000Z`, "week = Mon 00:00 DR time");
    // Weekly hours shown on the public profile: 09:00–09:30 on that Dominican weekday.
    const dow = new Date(`${day}T12:00:00.000Z`).getUTCDay();
    assert.deepEqual(
      getDoctor("doc-1")!.hours.filter((h) => h.locationId === "loc-1"),
      [{ locationId: "loc-1", dayOfWeek: dow, openTime: "09:00", closeTime: "09:30" }]
    );

    // 2) The patient booking grid gets the slot at 13:00Z (= its 9:00 a. m. row).
    const from = drWallClockToIso(day, 0, 0);
    const to = drWallClockToIso(addDaysToDateKey(day, 1), 0, 0);
    const slots = await call(
      "GET",
      `/doctors/doc-1/slots?locationId=loc-1&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      undefined,
      false
    );
    assert.equal(slots.status, 200);
    assert.equal(slots.json.length, 1);
    assert.equal(slots.json[0].start, `${day}T13:00:00.000Z`);
    assert.equal(formatDrTime(slots.json[0].start, "es"), "9:00 a. m.");

    // 3) Patient books it: stored instant is 13:00Z.
    const booked = await call(
      "POST",
      "/bookings",
      {
        doctorId: "doc-1",
        slotId: slots.json[0].id,
        patientName: "Paciente TZ", cedula: "00112345678",
        phone: "809-555-0199",
        email: "paciente.tz@example.com",
      },
      false
    );
    assert.equal(booked.status, 201, JSON.stringify(booked.json));
    const booking = booked.json as Booking;
    assert.equal(booking.start, `${day}T13:00:00.000Z`);
    assert.equal(booking.end, `${day}T13:30:00.000Z`);

    // 4) Mis reservas: upcoming at the top, 9:00 a. m.
    const mine = await call("GET", "/doctors/me/bookings");
    assert.equal(mine.status, 200);
    const list = mine.json as Booking[];
    const upcoming = list.filter(
      (b) => (b.status === "confirmed" || b.status === "pending") && Date.parse(b.end) > Date.now()
    );
    assert.deepEqual(
      list.slice(0, upcoming.length).map((b) => b.id),
      [...upcoming].sort((a, b) => a.start.localeCompare(b.start)).map((b) => b.id),
      "upcoming bookings come first, soonest first"
    );
    const row = list.find((b) => b.id === booking.id)!;
    assert.equal(row.start, `${day}T13:00:00.000Z`);
    assert.equal(formatDrTime(row.start, "es"), "9:00 a. m.");
    assert.equal(formatDrTime(row.start, "en"), "9:00 AM");
    assert.match(formatDrDateTime(row.start, "es"), /, 9:00 a\. m\.$/);

    // 5) Blocked-time conflict list (preview of a 9:00–10:00 block that day).
    const preview = await call("POST", "/doctors/me/blocks/preview", {
      startDate: day,
      endDate: day,
      allDay: false,
      startTime: "09:00",
      endTime: "10:00",
      locationId: "loc-1",
    });
    assert.equal(preview.status, 200, JSON.stringify(preview.json));
    const conflicts = preview.json.conflicts as Booking[];
    assert.deepEqual(conflicts.map((b) => b.id), [booking.id]);
    assert.equal(formatDrTime(conflicts[0]!.start, "es"), "9:00 a. m.");
    // A block from 10:00 does not catch the 9:00 booking.
    const later = await call("POST", "/doctors/me/blocks/preview", {
      startDate: day,
      allDay: false,
      startTime: "10:00",
      endTime: "12:00",
    });
    assert.deepEqual(later.json.conflicts, []);

    // 6) Google Calendar event: the 13:00Z instant, in America/Santo_Domingo.
    let eventBody: any = null;
    setGoogleHttpClient({
      fetch: (async (_url: string | URL | Request, init?: RequestInit) => {
        eventBody = JSON.parse(String(init?.body ?? "{}"));
        return new Response(JSON.stringify({ id: "evt-tz" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }) as typeof fetch,
    });
    await createCalendarEvent("access", {
      summary: "Cita",
      startIso: row.start,
      endIso: row.end,
    });
    assert.equal(eventBody.start.dateTime, `${day}T13:00:00.000Z`);
    assert.equal(eventBody.start.timeZone, "America/Santo_Domingo");
    assert.equal(CALENDAR_TIME_ZONE, "America/Santo_Domingo");
    assert.equal(formatDrTime(eventBody.start.dateTime, "es"), "9:00 a. m.");

    // 7) Doctor cancels → the patient email says 9:00 a. m.
    const email = buildCancellationEmail({
      to: booking.email,
      patientName: booking.patientName,
      doctorName: "Dra. María Fernández",
      start: booking.start,
    });
    assert.match(email.text, /Hora: 9:00 a\. m\. \(hora de República Dominicana\)/);
    assert.ok(String(email.html).includes("9:00 a. m."));
    assert.ok(!email.text.includes("5:00 a. m."));

    process.env.RESEND_API_KEY = "re_test_key";
    process.env.MAIL_FROM = "DoctoresRD <citas@doctoresrd.com>";
    const sent: string[] = [];
    setMailHttpClient({
      fetch: (async (_url: string | URL | Request, init?: RequestInit) => {
        sent.push(String(init?.body ?? ""));
        return new Response(JSON.stringify({ id: "email-tz" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }) as typeof fetch,
    });
    const cancelled = await call("POST", `/doctors/me/bookings/${booking.id}/cancel`, {
      reason: "Prueba",
    });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.json));
    assert.equal(cancelled.json.emailSent, true);
    assert.equal(sent.length, 1);
    const payload = JSON.parse(sent[0]!) as { text: string; html: string };
    assert.match(payload.text, /Hora: 9:00 a\. m\./);

    // Cancelled → no longer at the top.
    const after = (await call("GET", "/doctors/me/bookings")).json as Booking[];
    const idx = after.findIndex((b) => b.id === booking.id);
    assert.ok(after.slice(idx + 1).every((b) => b.status !== "confirmed" || Date.parse(b.end) <= Date.now()));
  });

  it("patient picks 2:30 p. m.: slot, POST /bookings response, Mis reservas and email all say 2:30 p. m.; stored 18:30Z", async () => {
    // Rafael's report: picking 2:30 p. m. showed as 10:30 a. m. (4-hour shift).
    const day = addDaysToDateKey(drTodayKey(), 52);
    const cell = drWallClockToIso(day, 14, 30); // the grid's 2:30 p. m. cell
    assert.equal(cell, `${day}T18:30:00.000Z`);
    const saved = await call("PUT", "/doctors/me/availability", {
      locationId: "loc-2",
      weekStart: drWeekStartMonday(day),
      enabledStarts: [cell],
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));

    const from = drWallClockToIso(day, 0, 0);
    const to = drWallClockToIso(addDaysToDateKey(day, 1), 0, 0);
    const slots = await call(
      "GET",
      `/doctors/doc-1/slots?locationId=loc-2&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      undefined,
      false
    );
    const slot = (slots.json as Array<{ id: string; start: string }>).find((s) => s.start === cell);
    assert.ok(slot, "2:30 p. m. slot offered to the patient at 18:30Z");
    assert.equal(formatDrTime(slot!.start, "es"), "2:30 p. m.");

    const res = await call(
      "POST",
      "/bookings",
      { doctorId: "doc-1", slotId: slot!.id, patientName: "Paciente 2:30", cedula: "00112345678", phone: "809-555-0230", email: "p230@example.com" },
      false
    );
    assert.equal(res.status, 201, JSON.stringify(res.json));
    const b = res.json as Booking;
    // The booking API response (what the confirmation page renders).
    assert.equal(b.start, `${day}T18:30:00.000Z`);
    assert.equal(b.end, `${day}T19:00:00.000Z`);
    assert.equal(formatDrTime(b.start, "es"), "2:30 p. m.");
    assert.equal(formatDrTime(b.end, "es"), "3:00 p. m.");
    assert.equal(formatDrTime(b.start, "en"), "2:30 PM");
    assert.notEqual(formatDrTime(b.start, "es"), "10:30 a. m.");

    const mine = (await call("GET", "/doctors/me/bookings")).json as Booking[];
    const row = mine.find((x) => x.id === b.id)!;
    assert.equal(row.start, `${day}T18:30:00.000Z`);
    assert.equal(formatDrTime(row.start, "es"), "2:30 p. m.");
    const email = buildCancellationEmail({
      to: b.email,
      patientName: b.patientName,
      doctorName: "Dra. María Fernández",
      start: row.start,
    });
    assert.match(email.text, /Hora: 2:30 p\. m\./);
    // Clean up so later tests see no stray booking.
    const c = await call("POST", `/doctors/me/bookings/${b.id}/cancel`, { reason: "test" });
    assert.equal(c.status, 200);
  });

  it("seed weekly hours generate slots at the same Dominican local hours", async () => {
    // Public slot access now also requires a verified doctor.
    getDoctor("doc-2")!.verificationStatus = "verified";
    // doc-2 / loc-3 is open Mon/Wed 10:00–18:00 and Fri 10:00–16:00 in the seed
    // (Wednesday: the seed has a special-hours exception on one Monday).
    const wednesday = addDaysToDateKey(drWeekStartMonday(addDaysToDateKey(drTodayKey(), 7)), 2);
    const from = drWallClockToIso(wednesday, 0, 0);
    const to = drWallClockToIso(addDaysToDateKey(wednesday, 1), 0, 0);
    const res = await call(
      "GET",
      `/doctors/doc-2/slots?locationId=loc-3&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      undefined,
      false
    );
    assert.equal(res.status, 200);
    const starts = (res.json as Array<{ start: string }>).map((s) => s.start).sort();
    assert.ok(starts.length > 0, "seeded slots next Wednesday");
    assert.equal(starts[0], drWallClockToIso(wednesday, 10, 0), "first slot 10:00 a. m. DR = 14:00Z");
    assert.equal(formatDrTime(starts[0]!, "es"), "10:00 a. m.");
    assert.equal(formatDrTime(starts[starts.length - 1]!, "es"), "5:30 p. m.", "last slot before 6:00 p. m.");
  });
});
