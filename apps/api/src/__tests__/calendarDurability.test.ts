import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import type { Booking } from "@doctoresrd/shared";
import { bookings } from "../data/fake";
import { clearBookingEventId, getBookingEventId, resetCalendarStoreForTests, setBookingEventId, setCalendarConnection } from "../data/calendarStore";
import { setDataBackend } from "../data/persistence";
import { calendarEventId, clearCreatedEventLog, createdEventLog, removeCalendarEventForBooking, resetGoogleHttpClient, setGoogleHttpClient, syncBookingToCalendar } from "../services/googleCalendar";

const keys = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_CALENDAR_REDIRECT_URI"] as const;
const previous = keys.map((k) => process.env[k]);
let booking: Booking, calls: string[], remote: Map<string, any>;
const backend = (flush: () => Promise<void>) => ({ mode: "database" as const, ready: true, generation: 0, flush, init: async () => {}, reload: async () => {}, scheduleFlush: () => {}, stats: () => ({}) });
beforeEach(() => {
  for (const k of keys) process.env[k] = "test-only";
  resetCalendarStoreForTests(); clearCreatedEventLog(); calls = []; remote = new Map();
  booking = { id: "calendar-durability", doctorId: "doc-1", locationId: "loc-1", slotId: "slot-durability", patientName: "Prueba", phone: "8095550100", email: "test@example.com", status: "confirmed", start: "2099-01-01T13:00:00Z", end: "2099-01-01T13:30:00Z", createdAt: new Date().toISOString(), calendarRevision: 0 };
  bookings.push(booking);
  setCalendarConnection({ doctorId: booking.doctorId, refreshToken: "test-refresh", email: "doctor@example.com", connectedAt: new Date().toISOString(), fake: false });
  setGoogleHttpClient({ fetch: (async (url, init) => {
    const u = String(url); calls.push(u);
    if (u.endsWith("/token")) return new Response(JSON.stringify({ access_token: "test-access", expires_in: 3600 }));
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      if (remote.has(body.id)) return new Response("{}", { status: 409 });
      remote.set(body.id, body); return new Response(JSON.stringify({ id: body.id }));
    }
    const id = new URL(u).pathname.split("/").at(-1)!;
    if (init?.method === "DELETE") { remote.delete(id); return new Response(null, { status: 204 }); }
    return new Response(JSON.stringify(remote.get(id)), { status: remote.has(id) ? 200 : 404 });
  }) as typeof fetch });
});
afterEach(() => {
  setDataBackend(null); resetCalendarStoreForTests(); resetGoogleHttpClient();
  const index = bookings.findIndex((b) => b.id === booking.id); if (index !== -1) bookings.splice(index, 1);
  keys.forEach((k, i) => { if (previous[i] === undefined) delete process.env[k]; else process.env[k] = previous[i]; });
});
it("persists booking/revision before Google and mapping before reporting sync success", async () => {
  let flushes = 0;
  setDataBackend(backend(async () => {
    if (++flushes === 1) { assert.equal(calls.length, 0); assert.equal(getBookingEventId(booking.id), undefined); }
    else assert.equal(getBookingEventId(booking.id)!.eventId, calendarEventId(booking));
  }));
  const result = await syncBookingToCalendar(booking);
  assert.equal(result!.id, calendarEventId(booking)); assert.equal(flushes, 2); assert.equal(remote.size, 1); assert.equal(createdEventLog.length, 1);
});
it("a failed pre-provider flush never creates an orphan Google event", async () => {
  setDataBackend(backend(async () => { throw new Error("booking not saved"); }));
  await assert.rejects(syncBookingToCalendar(booking), /booking not saved/);
  assert.equal(calls.length, 0); assert.equal(remote.size, 0);
});
it("lost mapping after a successful insert reattaches the exact durable ID, not another event", async () => {
  let flushes = 0;
  setDataBackend(backend(async () => { if (++flushes === 2) { clearBookingEventId(booking.id); throw new Error("mapping not saved"); } }));
  await assert.rejects(syncBookingToCalendar(booking), /mapping not saved/);
  assert.equal(remote.size, 1); assert.equal(createdEventLog.length, 0);
  const again = await syncBookingToCalendar(booking);
  assert.equal(again!.id, calendarEventId(booking)); assert.equal(remote.size, 1); assert.equal(createdEventLog.length, 1);
});
it("reload or a newer revision during persistence fences the old request before Google", async () => {
  const old = { ...booking };
  setDataBackend(backend(async () => { booking.calendarRevision = 1; }));
  assert.equal(await syncBookingToCalendar(old), null); assert.equal(calls.length, 0);
  const changed = backend(async () => { changed.generation++; }); setDataBackend(changed);
  await assert.rejects(syncBookingToCalendar(booking), /reloaded/); assert.equal(calls.length, 0);
});
it("cancel/reschedule persistence failure cannot delete the prior Google event", async () => {
  setBookingEventId(booking.id, booking.doctorId, "prior-event");
  setDataBackend(backend(async () => { throw new Error("cancellation not saved"); }));
  assert.equal(await removeCalendarEventForBooking(booking), "failed"); assert.equal(calls.length, 0);
  assert.equal(getBookingEventId(booking.id)!.eventId, "prior-event");
});
