import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Server } from "node:http";
import express from "express";
import { bookings } from "../data/fake";
import { fakeBookingStore, upsertSlots } from "../data/slotStore";
import { signToken } from "../middleware/auth";
import { doctorAgendaRouter } from "../routes/doctorAgenda";

const DAY = 86400000;
let n = 0;
function slot(daysAhead = 4, doctorId = "doc-1"): string {
  n += 1;
  const start = new Date(Date.now() + daysAhead * DAY + n * 3600000);
  start.setUTCSeconds(0, 0);
  const id = `slot-agenda-${n}-${start.getTime()}`;
  upsertSlots([{ id, doctorId, locationId: "loc-1", start: start.toISOString(), end: new Date(start.getTime() + 1800000).toISOString(), status: "open" }]);
  return id;
}
const tok = (d: string) => signToken({ sub: d, role: "doctor", email: `${d}@x.com` });

async function withApp(run: (call: (m: string, p: string, body?: unknown, d?: string) => Promise<{ status: number; json: any }>) => Promise<void>) {
  const app = express();
  app.use(express.json());
  app.use("/doctors", doctorAgendaRouter);
  const server: Server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no addr");
  const base = `http://127.0.0.1:${addr.port}`;
  try {
    await run(async (m, p, body, d = "doc-1") => {
      const res = await fetch(base + p, { method: m, headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok(d)}` }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, json: await res.json() };
    });
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

describe("inline agenda: doctor booking actions", () => {
  it("creates a booking without email, marks the slot booked, rejects double booking", async () => {
    await withApp(async (call) => {
      const s = slot();
      const r = await call("POST", "/doctors/me/bookings", { slotId: s, patientName: "Ana Pérez", cedula: "00112345678", phone: "809-555-1111" });
      assert.equal(r.status, 201);
      assert.equal(r.json.status, "confirmed");
      assert.equal(r.json.email, "");
      assert.equal(fakeBookingStore.findSlot(s)?.status, "booked");
      assert.equal(r.json.cedula, "00112345678");
      const noCed = await call("POST", "/doctors/me/bookings", { slotId: slot(5), patientName: "Sin Cédula", phone: "809" });
      assert.equal(noCed.status, 400);
      assert.equal(noCed.json.code, "INVALID_CEDULA");
      const again = await call("POST", "/doctors/me/bookings", { slotId: s, patientName: "Otra", cedula: "00112345678", phone: "809" });
      assert.equal(again.status, 409);
      const missing = await call("POST", "/doctors/me/bookings", { slotId: slot(), phone: "809" });
      assert.equal(missing.status, 400);
    });
  });

  it("refuses another doctor's slot and another doctor's booking", async () => {
    await withApp(async (call) => {
      const r = await call("POST", "/doctors/me/bookings", { slotId: slot(4, "doc-2"), patientName: "X", cedula: "00112345678", phone: "809" });
      assert.equal(r.status, 404);
      const mine = await call("POST", "/doctors/me/bookings", { slotId: slot(), patientName: "Y", cedula: "00112345678", phone: "809" });
      const other = await call("PATCH", `/doctors/me/bookings/${mine.json.id}`, { phone: "1" }, "doc-2");
      assert.equal(other.status, 404);
    });
  });

  it("edits patient details and reschedules, freeing the old slot", async () => {
    await withApp(async (call) => {
      const s1 = slot();
      const s2 = slot();
      const b = (await call("POST", "/doctors/me/bookings", { slotId: s1, patientName: "Luis", cedula: "00112345678", phone: "809" })).json;
      const e = await call("PATCH", `/doctors/me/bookings/${b.id}`, { patientName: "Luis Gómez", email: "luis@example.com" });
      assert.equal(e.status, 200);
      assert.equal(e.json.patientName, "Luis Gómez");
      const bad = await call("PATCH", `/doctors/me/bookings/${b.id}`, { email: "nope" });
      assert.equal(bad.status, 400);
      const r = await call("POST", `/doctors/me/bookings/${b.id}/reschedule`, { slotId: s2 });
      assert.equal(r.status, 200);
      assert.equal(r.json.slotId, s2);
      assert.equal(fakeBookingStore.findSlot(s1)?.status, "open");
      assert.equal(fakeBookingStore.findSlot(s2)?.status, "booked");
      assert.equal(bookings.find((x) => x.id === b.id)?.start, fakeBookingStore.findSlot(s2)?.start);
      const same = await call("POST", `/doctors/me/bookings/${b.id}/reschedule`, { slotId: s2 });
      assert.equal(same.status, 409);
    });
  });

  it("confirms pending bookings and marks past ones attended", async () => {
    await withApp(async (call) => {
      const b = (await call("POST", "/doctors/me/bookings", { slotId: slot(), patientName: "P", cedula: "00112345678", phone: "809" })).json;
      const future = await call("POST", `/doctors/me/bookings/${b.id}/confirm`);
      assert.equal(future.status, 409);
      const row = bookings.find((x) => x.id === b.id)!;
      row.status = "pending";
      assert.equal((await call("POST", `/doctors/me/bookings/${b.id}/confirm`)).json.status, "confirmed");
      row.start = new Date(Date.now() - DAY).toISOString();
      assert.equal((await call("POST", `/doctors/me/bookings/${b.id}/confirm`)).status, 409, "ongoing appointments cannot complete");
      assert.equal((await call("POST", `/doctors/me/bookings/${b.id}/no-show`)).status, 409);
      row.end = new Date(Date.now() - 1000).toISOString();
      bookings[bookings.findIndex((x) => x.id === b.id)] = { ...bookings.find((x) => x.id === b.id)!, start: row.start, end: row.end };
      assert.equal((await call("POST", `/doctors/me/bookings/${b.id}/confirm`)).json.status, "completed");
    });
  });
  it("only an ended confirmed appointment can be explicitly marked no-show", async () => {
    await withApp(async (call) => {
      const b = (await call("POST", "/doctors/me/bookings", { slotId: slot(), patientName: "P", cedula: "00112345678", phone: "809" })).json;
      const row = bookings.find((x) => x.id === b.id)!;
      row.start = new Date(Date.now() - DAY).toISOString(); row.end = new Date(Date.now() - 1000).toISOString();
      assert.equal((await call("POST", `/doctors/me/bookings/${b.id}/no-show`)).json.status, "no_show");
      assert.equal((await call("POST", `/doctors/me/bookings/${b.id}/confirm`)).status, 409);
      assert.equal((await call("POST", `/doctors/me/bookings/${b.id}/no-show`)).status, 409);
      assert.equal((await call("POST", `/doctors/me/bookings/${b.id}/reschedule`, { slotId: slot() })).status, 409);
    });
  });

});
