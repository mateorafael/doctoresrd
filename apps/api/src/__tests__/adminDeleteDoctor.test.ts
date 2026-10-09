/**
 * Admin DELETE /admin/doctors/:id: blocked while the doctor has any
 * non-cancelled booking; a doctor whose bookings are all cancelled (test /
 * demo accounts) is deleted together with those bookings.
 */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import type { Booking } from "@doctoresrd/shared";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { findDoctorCredByEmail, registerDoctorUser } from "../data/authStore";
import { bookings, getDoctor } from "../data/fake";
import {
  getBookingEventId,
  getCalendarConnection,
  setBookingEventId,
  setCalendarConnection,
} from "../data/calendarStore";
import { resetAllRateLimitsForTests } from "../services/rateLimit";

const admin = signToken({ sub: "admin", role: "admin", email: "admin" });
let server: Server;
let base = "";
let n = 0;

async function del(id: string) {
  const res = await fetch(`${base}/admin/doctors/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${admin}` },
  });
  return { status: res.status, body: await res.json() };
}

function addBooking(doctorId: string, status: Booking["status"]): Booking {
  n += 1;
  const b: Booking = {
    id: `book-deltest-${Date.now()}-${n}`,
    doctorId,
    locationId: "loc-x",
    slotId: `slot-deltest-${n}`,
    patientName: "Paciente Prueba",
    phone: "8095550000",
    email: "paciente@doctoresrd-test.com",
    status,
    start: new Date(Date.now() + 86_400_000).toISOString(),
    end: new Date(Date.now() + 88_200_000).toISOString(),
    createdAt: new Date().toISOString(),
    ...(status === "cancelled" ? { cancelledAt: new Date().toISOString(), cancelledBy: "doctor" as const } : {}),
  };
  bookings.push(b);
  return b;
}

async function newDoctor() {
  n += 1;
  const email = `deltest${Date.now()}${n}@doctoresrd-test.com`;
  const doc = await registerDoctorUser({ email, password: "Password123!", name: `Dr. Borrar ${n}` });
  return { doc, email };
}

before(async () => {
  resetAllRateLimitsForTests();
  const app = createApp();
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  base = `http://127.0.0.1:${addr.port}`;
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("admin delete doctor", () => {
  it("deletes a doctor with no bookings", async () => {
    const { doc, email } = await newDoctor();
    const r = await del(doc.id);
    assert.equal(r.status, 200);
    assert.equal(r.body.deleted, doc.id);
    assert.equal(getDoctor(doc.id), undefined);
    assert.equal(findDoctorCredByEmail(email), undefined);
  });

  for (const status of ["confirmed", "pending", "completed"] as const) {
    it(`refuses (409 HAS_BOOKINGS) while a booking is ${status}`, async () => {
      const { doc } = await newDoctor();
      addBooking(doc.id, "cancelled");
      const live = addBooking(doc.id, status);
      const r = await del(doc.id);
      assert.equal(r.status, 409);
      assert.equal(r.body.code, "HAS_BOOKINGS");
      assert.ok(getDoctor(doc.id));
      assert.ok(bookings.some((b) => b.id === live.id));
      assert.equal(bookings.filter((b) => b.doctorId === doc.id).length, 2);
    });
  }

  it("deletes a doctor whose bookings are all cancelled, with those bookings", async () => {
    const { doc, email } = await newDoctor();
    const a = addBooking(doc.id, "cancelled");
    const b = addBooking(doc.id, "cancelled");
    setBookingEventId(a.id, doc.id, "gcal-evt-1", true);
    setCalendarConnection({
      doctorId: doc.id,
      email: "doc@gmail.com",
      refreshToken: "fake-refresh",
      connectedAt: new Date().toISOString(),
      fake: true,
    } as Parameters<typeof setCalendarConnection>[0]);
    const other = await newDoctor();
    const keep = addBooking(other.doc.id, "cancelled");

    const r = await del(doc.id);
    assert.equal(r.status, 200);
    assert.equal(getDoctor(doc.id), undefined);
    assert.equal(findDoctorCredByEmail(email), undefined);
    assert.equal(bookings.some((x) => x.id === a.id || x.id === b.id), false);
    assert.equal(getBookingEventId(a.id), undefined);
    assert.equal(getCalendarConnection(doc.id), undefined);
    // Other doctors' bookings are untouched.
    assert.ok(bookings.some((x) => x.id === keep.id));
  });
});
