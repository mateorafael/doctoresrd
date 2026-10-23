/** Item 6: bookings made by a logged-in patient are linked to the account; "Mis citas" + cancel. */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, afterEach, before, describe, it } from "node:test";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { registerPatient } from "../data/accountStore";
import { bookings } from "../data/fake";
import { resetMailHttpClient, setMailHttpClient } from "../services/mail";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { ensureAuthSeeded } from "../data/authStore";

let server: Server;
let base = "";
let sent: Array<{ to: string[]; subject: string; text: string }> = [];

async function call(path: string, init: { method?: string; token?: string; json?: unknown } = {}) {
  const res = await fetch(`${base}${path}`, {
    method: init.method ?? (init.json !== undefined ? "POST" : "GET"),
    headers: {
      ...(init.json !== undefined ? { "content-type": "application/json" } : {}),
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

before(async () => {
  ensureAuthSeeded();
  const app = createApp();
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  base = `http://127.0.0.1:${addr.port}`;
});
after(async () => {
  resetMailHttpClient();
  delete process.env.RESEND_API_KEY;
  delete process.env.MAIL_FROM;
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
afterEach(() => {
  sent = [];
  resetAllRateLimitsForTests();
});

let n = 0;
async function newPatient() {
  n += 1;
  const cedula = `402${String(Date.now()).slice(-7)}${n}`.slice(0, 11);
  const p = await registerPatient({
    email: `mis-citas-${Date.now()}-${n}@example.com`,
    cedula,
    password: "Clave-segura-2026",
    name: `Paciente Citas ${n}`,
    phone: null,
    birthDate: null,
  });
  return { p, token: signToken({ sub: p.id, role: "patient", email: p.email ?? "" }) };
}

async function openSlots(): Promise<Array<{ id: string; start: string }>> {
  const from = new Date(Date.now() + 2 * 86400_000).toISOString();
  const to = new Date(Date.now() + 30 * 86400_000).toISOString();
  const r = await call(`/doctors/doc-1/slots?locationId=loc-1&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return (r.body as Array<{ id: string; start: string; status?: string }>).filter((s) => !s.status || s.status === "open");
}

async function book(slotId: string, token?: string) {
  return call("/bookings", {
    token,
    json: { doctorId: "doc-1", slotId, patientName: "Paciente Citas", cedula: "00112345678", phone: "8095550000", email: "citas@example.com" },
  });
}

describe("Mis citas", () => {
  it("cédula: required + validated (ES/EN error), saved and shown in Mis citas", async () => {
    const { token } = await newPatient();
    const slotId = (await openSlots())[0].id;
    const bad = await call("/bookings", { token, json: { doctorId: "doc-1", slotId, patientName: "Ced", phone: "8095550000", email: "c@example.com", cedula: "123" } });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, "INVALID_CEDULA");
    assert.match(bad.body.error.message, /Cédula inválida/);
    assert.match(bad.body.error.message, /digits/);
    const ok = await call("/bookings", { token, json: { doctorId: "doc-1", slotId, patientName: "Ced", phone: "8095550000", email: "c@example.com", cedula: "001-1234567-8" } });
    assert.equal(ok.status, 201);
    const mine = await call("/patients/me/bookings", { token });
    const v = mine.body.upcoming.find((b: { id: string }) => b.id === ok.body.id);
    assert.equal(v.cedula, "00112345678");
  });

  it("logged-in booking is linked; anonymous booking is not (no email matching)", async () => {
    const { p, token } = await newPatient();
    const slots = await openSlots();
    assert.ok(slots.length >= 2, "need two open slots");
    const linked = await book(slots[0]!.id, token);
    assert.equal(linked.status, 201, JSON.stringify(linked.body));
    assert.equal(linked.body.patientId, p.id);
    const anon = await book(slots[1]!.id);
    assert.equal(anon.status, 201);
    assert.equal(anon.body.patientId, undefined);

    const mine = await call("/patients/me/bookings", { token });
    assert.equal(mine.status, 200);
    assert.deepEqual(mine.body.upcoming.map((b: { id: string }) => b.id), [linked.body.id]);
    assert.equal(mine.body.past.length, 0);
    const v = mine.body.upcoming[0];
    assert.equal(v.canCancel, true);
    assert.ok(v.doctorName);
  });

  it("a doctor token on /bookings doesn't link anything; other roles can't read Mis citas", async () => {
    const slots = await openSlots();
    const doctorTok = signToken({ sub: "doc-1", role: "doctor", email: "x@example.com" });
    const r = await book(slots[0]!.id, doctorTok);
    assert.equal(r.status, 201);
    assert.equal(r.body.patientId, undefined);
    assert.equal((await call("/patients/me/bookings", { token: doctorTok })).status, 403);
    assert.equal((await call("/patients/me/bookings")).status, 401);
  });

  it("patient cancels their own future booking: slot freed, doctor emailed; can't cancel twice or others'", async () => {
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.MAIL_FROM = "DoctoresRD <citas@doctoresrd.com>";
    setMailHttpClient({
      fetch: (async (_u: unknown, init?: { body?: unknown }) => {
        sent.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ id: "em" }), { status: 200 });
      }) as typeof fetch,
    });
    const a = await newPatient();
    const b = await newPatient();
    const slots = await openSlots();
    const bk = await book(slots[0]!.id, a.token);
    assert.equal(bk.status, 201);
    await new Promise((r) => setTimeout(r, 50));
    sent = [];

    const other = await call(`/patients/me/bookings/${bk.body.id}/cancel`, { token: b.token, json: {} });
    assert.equal(other.status, 404);

    const ok = await call(`/patients/me/bookings/${bk.body.id}/cancel`, { token: a.token, json: {} });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.booking.status, "cancelled");
    assert.equal(ok.body.booking.cancelledBy, "patient");
    assert.equal(ok.body.booking.canCancel, false);
    assert.equal(bookings.find((x) => x.id === bk.body.id)!.cancelledBy, "patient");
    assert.ok(sent.some((m) => /Cita cancelada por el paciente/.test(m.subject)), "doctor emailed");

    const again = await call(`/patients/me/bookings/${bk.body.id}/cancel`, { token: a.token, json: {} });
    assert.equal(again.status, 409);
    // Slot is open again.
    const reopened = (await openSlots()).some((s) => s.id === slots[0]!.id);
    assert.ok(reopened, "slot freed");
  });

  it("past bookings can't be cancelled and are listed under past", async () => {
    const { p, token } = await newPatient();
    const start = new Date(Date.now() - 3 * 86400_000).toISOString();
    bookings.push({
      id: `book-past-${p.id}`, doctorId: "doc-1", locationId: "loc-1", slotId: "x", patientName: "P", cedula: "00112345678", phone: "1", email: "p@example.com",
      status: "confirmed", start, end: start, createdAt: start, patientId: p.id,
    });
    const mine = await call("/patients/me/bookings", { token });
    assert.equal(mine.body.past.length, 1);
    assert.equal(mine.body.past[0].canCancel, false);
    const r = await call(`/patients/me/bookings/book-past-${p.id}/cancel`, { token, json: {} });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, "BOOKING_NOT_CANCELLABLE");
  });
});
