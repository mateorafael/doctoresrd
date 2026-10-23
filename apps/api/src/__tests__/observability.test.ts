/**
 * Step 14 — Observability: request ids, error shape, redaction, event log
 * (Registro), admin events API, client error reporter, /health version.
 */
import { getAdminPassword, getAdminUsername } from "../data/authStore";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { after, before, beforeEach, describe, it } from "node:test";
import type { Server } from "node:http";
import pino from "pino";
import type { AppEvent } from "@doctoresrd/shared";
import { createApp } from "../app";
import { doctors } from "../data/fake";
import { upsertSlots } from "../data/slotStore";
import { signToken } from "../middleware/auth";
import { errorShapeMiddleware, looksEnglish, spanishMessage } from "../observability/errors";
import {
  EVENT_RING_CAPACITY,
  MemoryEventRepository,
  PrismaEventRepository,
  pruneOldEvents,
  recordEvent,
  resetEventsForTests,
  setEventRepository,
  type EventLogDelegate,
} from "../observability/events";
import { MemoryEventReadStore, PrismaEventReadStore, setEventReadStore } from "../observability/eventReads";
import { REDACT_PATHS } from "../observability/logger";
import { getCommitInfo, versionLabel } from "../observability/version";
import { maskEmail, passesLuhn, redactText, redactValue, REDACTED } from "../observability/redact";
import { generateRequestId, sanitizeRequestId } from "../observability/requestContext";
import { mapPaymentEvent } from "../observability/paymentEvents";
import { CLIENT_ERRORS_PER_IP, resetClientErrorLimitsForTests } from "../routes/clientErrors";
import { LOGIN_FAIL_EVENTS_PER_IP, resetLoginFailEventsForTests } from "../routes/auth";
import { expireEndedBoosts, resetBoostExpiryForTests } from "../services/boostExpiry";

const ADMIN = signToken({ sub: "admin-1", role: "admin", email: "admin" });
const doctorToken = (id: string) => signToken({ sub: id, role: "doctor", email: `${id}@example.com` });

let server: Server;
let base = "";

before(async () => {
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  delete process.env.RESEND_API_KEY;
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
  setEventRepository(null);
});

type Res = { status: number; json: any; headers: Headers };

async function call(path: string, init: RequestInit & { token?: string } = {}): Promise<Res> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  if (init.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  const res = await fetch(`${base}${path}`, { ...init, headers });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, json, headers: res.headers };
}

let slotCounter = 0;
function openSlot(doctorId = "doc-1", locationId = "loc-1"): string {
  slotCounter += 1;
  const start = new Date(Date.now() + 5 * 86400000);
  start.setUTCHours(14, slotCounter % 2 ? 0 : 30, 0, 0);
  start.setUTCDate(start.getUTCDate() + Math.floor(slotCounter / 2));
  const id = `slot-obs-${slotCounter}-${start.getTime()}`;
  upsertSlots([
    { id, doctorId, locationId, start: start.toISOString(), end: new Date(start.getTime() + 1800000).toISOString(), status: "open" },
  ]);
  return id;
}

describe("request id", () => {
  it("generates a short id, returns it in the header and in error bodies", async () => {
    const r = await call("/admin/doctors");
    const id = r.headers.get("x-request-id");
    assert.ok(id && /^[0-9a-f]{12}$/.test(id), `id: ${id}`);
    assert.equal(r.status, 401);
    assert.equal(r.json.error.requestId, id);
  });

  it("accepts a caller X-Request-Id and rejects unsafe ones", async () => {
    const ok = await call("/does-not-exist", { headers: { "X-Request-Id": "trace-abc-123" } });
    assert.equal(ok.headers.get("x-request-id"), "trace-abc-123");
    assert.equal(ok.json.error.requestId, "trace-abc-123");
    const bad = await call("/does-not-exist", { headers: { "X-Request-Id": "<script>alert(1)</script>" } });
    assert.notEqual(bad.headers.get("x-request-id"), "<script>alert(1)</script>");
    assert.equal(sanitizeRequestId("a b"), null);
    assert.equal(sanitizeRequestId("abc"), null);
    assert.match(generateRequestId(), /^[0-9a-f]{12}$/);
  });

  it("tags events recorded during the request with its id", async () => {
    const events = resetEventsForTests();
    const slotId = openSlot();
    const r = await call("/bookings", {
      method: "POST",
      headers: { "X-Request-Id": "req-booking-1" },
      body: JSON.stringify({ doctorId: "doc-1", slotId, patientName: "Ana Prueba", cedula: "00112345678", phone: "8095551234", email: "ana.prueba@example.com" }),
    });
    assert.equal(r.status, 201);
    const ev = events.all().find((e) => e.type === "booking.created");
    assert.ok(ev);
    assert.equal(ev!.requestId, "req-booking-1");
    assert.equal(ev!.doctorId, "doc-1");
    assert.match(ev!.summary, /Nueva cita/);
    assert.ok(!JSON.stringify(ev).includes("ana.prueba@example.com"), "no patient email in event");
    assert.ok(!JSON.stringify(ev).includes("8095551234"), "no patient phone in event");
  });
});

describe("error shape", () => {
  it("unknown route → 404 { error: { code, message (es), requestId } }", async () => {
    const r = await call("/nope");
    assert.equal(r.status, 404);
    assert.equal(r.json.error.code, "ROUTE_NOT_FOUND");
    assert.equal(r.json.error.message, "No encontramos lo que buscas.");
    assert.ok(r.json.error.requestId);
    assert.equal(r.json.code, "ROUTE_NOT_FOUND", "legacy top-level code kept");
  });

  it("legacy English route errors become Spanish; Spanish ones are kept; extra fields survive", async () => {
    const r = await call("/admin/doctors", { token: doctorToken("doc-1") });
    assert.equal(r.status, 403);
    assert.equal(r.json.error.code, "FORBIDDEN");
    assert.equal(r.json.error.message, "No tienes permiso para hacer esto.");
    assert.equal(r.json.error.detail, "Admin token required");

    const v = await call("/bookings", { method: "POST", body: JSON.stringify({ doctorId: "doc-1" }) });
    assert.equal(v.status, 400);
    assert.equal(v.json.error.code, "MISSING_PATIENT_FIELDS");
    assert.match(v.json.error.message, /Completa tu nombre/);

    assert.equal(spanishMessage(400, "X", "Esta cita ya fue cancelada.", null), "Esta cita ya fue cancelada.");
    assert.equal(looksEnglish("Perfil no disponible. / Profile not available."), false);
    assert.equal(looksEnglish("Doctor not found"), true);
  });

  it("invalid JSON → 400 INVALID_JSON in the same shape", async () => {
    const r = await call("/auth/admin/login", { method: "POST", body: "{nope" });
    assert.equal(r.status, 400);
    assert.equal(r.json.error.code, "INVALID_JSON");
    assert.ok(r.json.error.requestId);
  });

  it("unexpected errors → 500 generic Spanish message with request id + error.unhandled event with stack", async () => {
    const events = resetEventsForTests();
    const express = (await import("express")).default;
    const { requestContextMiddleware } = await import("../observability/requestContext");
    const { errorHandler } = await import("../observability/errors");
    const app = express();
    app.use(requestContextMiddleware);
    app.use(errorShapeMiddleware);
    app.get("/boom", () => {
      throw new Error("kaboom secret=sk_live_abcdefghijkl");
    });
    app.use(errorHandler);
    const s: Server = await new Promise((resolve) => {
      const x = app.listen(0, "127.0.0.1", () => resolve(x));
    });
    try {
      const port = (s.address() as { port: number }).port;
      const res = await fetch(`http://127.0.0.1:${port}/boom`, { headers: { "X-Request-Id": "boom-req-1" } });
      const body = (await res.json()) as any;
      assert.equal(res.status, 500);
      assert.equal(body.error.code, "INTERNAL_ERROR");
      assert.match(body.error.message, /Algo salió mal/);
      assert.match(body.error.message, /boom-req-1/);
      assert.ok(!JSON.stringify(body).includes("kaboom"), "internal message not leaked");
      const ev = events.all().find((e) => e.type === "error.unhandled");
      assert.ok(ev);
      assert.equal(ev!.level, "error");
      assert.equal(ev!.requestId, "boom-req-1");
      assert.match(String(ev!.details?.stack), /kaboom/);
      assert.ok(!JSON.stringify(ev).includes("sk_live_abcdefghijkl"), "stripe key redacted");
    } finally {
      await new Promise<void>((r) => s.close(() => r()));
    }
  });
});

describe("redaction", () => {
  it("redactValue drops secrets, masks emails/phones/cards, keeps ids and dates", () => {
    const out = redactValue({
      password: "hunter22",
      token: "abc",
      authorization: "Bearer xyz",
      stripeSignature: "t=1,v1=abc",
      email: "maria.fernandez@example.com",
      phone: "+1 809-555-1234",
      note: "tarjeta 4242 4242 4242 4242 y correo pedro@example.com, tel 809-555-9876",
      requestId: "1234567890ab",
      start: "2026-10-05T13:00:00.000Z",
      resetUrl: "https://x/reset?token=abc",
      pageUrl: "https://www.doctoresrd.com/doctor?code=secret#frag",
      nested: { apiKey: "k", ok: 1 },
    }) as Record<string, any>;
    assert.equal(out.password, REDACTED);
    assert.equal(out.token, REDACTED);
    assert.equal(out.authorization, REDACTED);
    assert.equal(out.stripeSignature, REDACTED);
    assert.equal(out.resetUrl, REDACTED);
    assert.equal(out.email, "ma***@example.com");
    assert.equal(out.phone, "***34");
    assert.ok(!out.note.includes("4242 4242"), out.note);
    assert.ok(out.note.includes("[CARD]"));
    assert.ok(out.note.includes("pe***@example.com"));
    assert.ok(!out.note.includes("555-9876"));
    assert.equal(out.requestId, "1234567890ab");
    assert.equal(out.start, "2026-10-05T13:00:00.000Z");
    assert.equal(out.pageUrl, "https://www.doctoresrd.com/doctor");
    assert.equal(out.nested.apiKey, REDACTED);
    assert.equal(out.nested.ok, 1);
    assert.equal(maskEmail("ab@x.io"), "ab***@x.io");
    assert.ok(passesLuhn("4242424242424242"));
    assert.match(redactText("Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.abcdefghijk"), /\[REDACTED\]/);
  });

  it("pino redacts auth headers / cookies / passwords with REDACT_PATHS", () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        lines.push(String(chunk));
        cb();
      },
    });
    const l = pino({ redact: { paths: REDACT_PATHS, censor: "[REDACTED]" } }, stream);
    l.info({ req: { headers: { authorization: "Bearer abc", cookie: "sid=1" } }, body: { password: "x" } }, "hi");
    const out = lines.join("");
    assert.ok(!out.includes("Bearer abc"));
    assert.ok(!out.includes("sid=1"));
    assert.ok(!out.includes('"password":"x"'));
  });

  it("event details are redacted before storage", () => {
    const events = resetEventsForTests();
    recordEvent({ type: "admin.action", summary: "x maria@example.com", details: { password: "p", email: "maria@example.com" } });
    const ev = events.all()[0];
    assert.equal(ev.details?.password, REDACTED);
    assert.equal(ev.details?.email, "ma***@example.com");
    assert.ok(!ev.summary.includes("maria@example.com"));
  });
});

describe("event recording", () => {
  beforeEach(() => {
    resetEventsForTests();
  });

  it("booking created + cancelled + mail skipped (not configured)", async () => {
    const events = resetEventsForTests();
    const slotId = openSlot();
    const b = await call("/bookings", {
      method: "POST",
      body: JSON.stringify({ doctorId: "doc-1", slotId, patientName: "Luis Prueba", cedula: "00112345678", phone: "8095550000", email: "luis@example.com" }),
    });
    assert.equal(b.status, 201);
    const c = await call(`/doctors/me/bookings/${b.json.id}/cancel`, {
      method: "POST",
      token: doctorToken("doc-1"),
      body: JSON.stringify({ reason: "prueba" }),
    });
    assert.equal(c.status, 200);
    const types = events.all().map((e) => e.type);
    assert.ok(types.includes("booking.created"));
    assert.ok(types.includes("booking.cancelled"));
    const skip = events.all().find((e) => e.type === "mail.skipped_unconfigured");
    assert.ok(skip);
    assert.equal(skip!.level, "warn");
    assert.equal(skip!.doctorId, "doc-1");
    const cancelled = events.all().find((e) => e.type === "booking.cancelled")!;
    assert.equal(cancelled.actorId, "doc-1");
    assert.equal(cancelled.actorRole, "doctor");
  });

  it("fake plan payment → payment.succeeded + subscription.status_changed", async () => {
    const events = resetEventsForTests();
    const doc = doctors.find((d) => d.subscriptionStatus === "none")!;
    const prev = { status: doc.subscriptionStatus, active: doc.active, ver: doc.verificationStatus, ex: doc.exequaturNumber, exs: doc.exequaturSpecialtyId };
    try {
      const r = await call("/billing/subscribe", {
        method: "POST",
        token: doctorToken(doc.id),
        body: JSON.stringify({ plan: "monthly", exequaturNumber: "4455", specialtyId: doc.specialtyId }),
      });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      const paid = events.all().find((e) => e.type === "payment.succeeded");
      assert.ok(paid, JSON.stringify(events.all().map((e) => e.type)));
      assert.equal(paid!.doctorId, doc.id);
      assert.ok(events.all().some((e) => e.type === "subscription.status_changed"));
    } finally {
      doc.subscriptionStatus = prev.status;
      doc.active = prev.active;
      doc.verificationStatus = prev.ver;
      doc.exequaturNumber = prev.ex;
      doc.exequaturSpecialtyId = prev.exs;
    }
  });

  it("Stripe webhook received / rejected", async () => {
    const events = resetEventsForTests();
    const ok = await call("/billing/webhook", {
      method: "POST",
      body: JSON.stringify({ id: `evt_obs_${Date.now()}`, type: "customer.created", data: { object: {} } }),
    });
    assert.equal(ok.status, 200);
    assert.ok(events.all().some((e) => e.type === "webhook.received" && /customer\.created/.test(e.summary)));

    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_obs";
    try {
      const bad = await call("/billing/webhook", { method: "POST", body: JSON.stringify({ type: "x", data: { object: {} } }) });
      assert.equal(bad.status, 400);
      assert.equal(bad.json.error.code, "WEBHOOK_SIGNATURE_INVALID");
      const rej = events.all().find((e) => e.type === "webhook.rejected");
      assert.ok(rej);
      assert.equal(rej!.level, "warn");
      assert.ok(!JSON.stringify(rej).includes("whsec_test_obs"));
    } finally {
      delete process.env.STRIPE_WEBHOOK_SECRET;
    }
  });

  it("payment event mapping covers failures and boosts", () => {
    assert.equal(mapPaymentEvent("invoice.payment_failed", "doc-1", {})[0]?.type, "payment.failed");
    assert.equal(mapPaymentEvent("fake.boost", "doc-1", {})[0]?.type, "boost.purchased");
    assert.deepEqual(
      mapPaymentEvent("checkout.session.completed", "doc-1", { kind: "boost" }).map((m) => m?.type),
      ["payment.succeeded", "boost.purchased"]
    );
    assert.equal(mapPaymentEvent("checkout.session.created", "doc-1", { kind: "subscribe", plan: "yearly" })[0]?.type, "payment.checkout_started");
  });

  it("failed logins are recorded without passwords, rate-aware per IP", async () => {
    const events = resetEventsForTests();
    resetLoginFailEventsForTests();
    for (let i = 0; i < LOGIN_FAIL_EVENTS_PER_IP + 3; i++) {
      const r = await call("/auth/doctor/login", {
        method: "POST",
        headers: { "X-Forwarded-For": "203.0.113.77" },
        body: JSON.stringify({ email: "maria.fernandez@example.com", password: "WrongPass!123" }),
      });
      assert.equal(r.status, 401);
      assert.equal(r.json.error.message, "Usuario o contraseña incorrectos.");
    }
    const fails = events.all().filter((e) => e.type === "auth.login_failed");
    assert.equal(fails.length, LOGIN_FAIL_EVENTS_PER_IP + 1, "N events + one 'suppressed' note");
    const dump = JSON.stringify(fails);
    assert.ok(!dump.includes("WrongPass!123"));
    assert.ok(!dump.includes("maria.fernandez@example.com"));
    assert.ok(dump.includes("ma***@example.com"));
  });

  it("boost.expired recorded once per boost", () => {
    const events = resetEventsForTests();
    resetBoostExpiryForTests();
    const doc = doctors.find((d) => d.id === "doc-2")!;
    const prev = { b: doc.isBoosted, e: doc.boostExpiresAt };
    doc.isBoosted = true;
    doc.boostExpiresAt = new Date(Date.now() - 1000).toISOString();
    try {
      assert.deepEqual(expireEndedBoosts(new Date(), 0), ["doc-2"]);
      assert.deepEqual(expireEndedBoosts(new Date(), 0), []);
      assert.equal(events.all().filter((e) => e.type === "boost.expired").length, 1);
    } finally {
      doc.isBoosted = prev.b;
      doc.boostExpiresAt = prev.e;
    }
  });

  it("ring buffer keeps only the newest events", async () => {
    const mem = new MemoryEventRepository(3);
    for (let i = 0; i < 5; i++) {
      await mem.insert({ id: `e${i}`, createdAt: new Date(1000 + i).toISOString(), level: "info", type: "admin.action", summary: `s${i}` });
    }
    assert.deepEqual(mem.all().map((e) => e.id), ["e4", "e3", "e2"]);
    assert.equal(EVENT_RING_CAPACITY, 5000);
  });
});

describe("GET /admin/events", () => {
  function seed(): MemoryEventRepository {
    const events = resetEventsForTests();
    const t0 = Date.parse("2026-09-20T15:00:00.000Z");
    recordEvent({ type: "booking.created", summary: "Nueva cita A", doctorId: "doc-1", requestId: "rq-a", now: new Date(t0) });
    recordEvent({ type: "payment.failed", summary: "Pago fallido B", doctorId: "doc-2", requestId: "rq-b", now: new Date(t0 + 86400000) });
    recordEvent({ type: "mail.failed", summary: "Correo falló C", doctorId: "doc-1", requestId: "rq-c", now: new Date(t0 + 2 * 86400000) });
    recordEvent({ type: "payment.succeeded", summary: "Pago exitoso D", doctorId: "doc-1", requestId: "rq-d", details: { plan: "anual-especial" }, now: new Date(t0 + 3 * 86400000) });
    return events;
  }

  it("requires an admin token", async () => {
    assert.equal((await call("/admin/events")).status, 401);
    assert.equal((await call("/admin/events", { token: doctorToken("doc-1") })).status, 403);
    assert.equal((await call("/admin/events/summary", { token: doctorToken("doc-1") })).status, 403);
  });

  it("newest first, filters by level, type prefix, doctor, text, DR date range; paginates", async () => {
    seed();
    const all = await call("/admin/events", { token: ADMIN });
    assert.equal(all.status, 200);
    assert.deepEqual(all.json.items.map((e: AppEvent) => e.summary), ["Pago exitoso D", "Correo falló C", "Pago fallido B", "Nueva cita A"]);

    const errs = await call("/admin/events?level=error", { token: ADMIN });
    assert.deepEqual(errs.json.items.map((e: AppEvent) => e.type), ["mail.failed"]);
    const warnErr = await call("/admin/events?level=error,warn", { token: ADMIN });
    assert.equal(warnErr.json.total, 2);

    const pay = await call("/admin/events?type=payment.", { token: ADMIN });
    assert.deepEqual(pay.json.items.map((e: AppEvent) => e.type), ["payment.succeeded", "payment.failed"]);
    const exact = await call("/admin/events?type=payment.failed", { token: ADMIN });
    assert.equal(exact.json.total, 1);

    const doc2 = await call("/admin/events?doctorId=doc-2", { token: ADMIN });
    assert.equal(doc2.json.total, 1);

    const byReq = await call("/admin/events?q=rq-c", { token: ADMIN });
    assert.deepEqual(byReq.json.items.map((e: AppEvent) => e.summary), ["Correo falló C"]);
    const byDetails = await call("/admin/events?q=ANUAL-ESPECIAL", { token: ADMIN });
    assert.equal(byDetails.json.total, 1);

    // 2026-09-21 in DR time only (B at 11:00 a. m. DR).
    const day = await call("/admin/events?from=2026-09-21&to=2026-09-21", { token: ADMIN });
    assert.deepEqual(day.json.items.map((e: AppEvent) => e.summary), ["Pago fallido B"]);

    const p1 = await call("/admin/events?pageSize=3&page=1", { token: ADMIN });
    assert.equal(p1.json.items.length, 3);
    assert.equal(p1.json.hasMore, true);
    const p2 = await call("/admin/events?pageSize=3&page=2", { token: ADMIN });
    assert.deepEqual(p2.json.items.map((e: AppEvent) => e.summary), ["Nueva cita A"]);
    assert.equal(p2.json.hasMore, false);
  });

  it("summary counts errors in the last 24h", async () => {
    resetEventsForTests();
    recordEvent({ type: "error.unhandled", summary: "reciente" });
    recordEvent({ type: "mail.failed", summary: "vieja", now: new Date(Date.now() - 2 * 86400000) });
    recordEvent({ type: "payment.failed", summary: "aviso" });
    const r = await call("/admin/events/summary", { token: ADMIN });
    assert.equal(r.status, 200);
    assert.equal(r.json.errorsLast24h, 1);
    assert.equal(r.json.warningsLast24h, 1);
    assert.equal(r.json.storage, "memory");
    assert.ok(r.json.lastErrorAt);
  });
});

describe("Registro read state (badge clears one by one)", () => {
  const OTHER_ADMIN = signToken({ sub: "admin-2", role: "admin", email: "admin2" });

  it("each opened error lowers this admin's unread count by one; other admins keep theirs", async () => {
    resetEventsForTests();
    setEventReadStore(new MemoryEventReadStore());
    const e1 = recordEvent({ type: "error.unhandled", summary: "uno" })!;
    const e2 = recordEvent({ type: "mail.failed", summary: "dos" })!;
    const old = recordEvent({ type: "mail.failed", summary: "vieja", now: new Date(Date.now() - 2 * 86400000) })!;
    const info = recordEvent({ type: "booking.created", summary: "cita" })!;

    let s = await call("/admin/events/summary", { token: ADMIN });
    assert.equal(s.json.errorsLast24h, 2);
    assert.equal(s.json.unreadErrorsLast24h, 2);

    const list = await call("/admin/events", { token: ADMIN });
    const unread = Object.fromEntries(list.json.items.map((e: AppEvent) => [e.id, e.unread]));
    assert.deepEqual(unread, { [e1.id]: true, [e2.id]: true, [old.id]: false, [info.id]: false });

    const r1 = await call("/admin/events/read", { method: "POST", token: ADMIN, body: JSON.stringify({ ids: [e1.id] }) });
    assert.equal(r1.status, 200);
    assert.equal(r1.json.unreadErrorsLast24h, 1);
    // Idempotent: opening it again does not lower the count twice.
    const again = await call("/admin/events/read", { method: "POST", token: ADMIN, body: JSON.stringify({ ids: [e1.id] }) });
    assert.equal(again.json.unreadErrorsLast24h, 1);

    const after1 = await call("/admin/events", { token: ADMIN });
    assert.equal(after1.json.items.find((e: AppEvent) => e.id === e1.id).unread, false);
    assert.equal(after1.json.items.find((e: AppEvent) => e.id === e2.id).unread, true);

    // Read state is per admin.
    s = await call("/admin/events/summary", { token: OTHER_ADMIN });
    assert.equal(s.json.unreadErrorsLast24h, 2);

    const r2 = await call("/admin/events/read", { method: "POST", token: ADMIN, body: JSON.stringify({ ids: [e2.id] }) });
    assert.equal(r2.json.unreadErrorsLast24h, 0);
    assert.equal(r2.json.errorsLast24h, 2);
  });

  it("validates the body and requires an admin", async () => {
    assert.equal((await call("/admin/events/read", { method: "POST", body: JSON.stringify({ ids: ["x"] }) })).status, 401);
    assert.equal(
      (await call("/admin/events/read", { method: "POST", token: doctorToken("doc-1"), body: JSON.stringify({ ids: ["x"] }) })).status,
      403
    );
    assert.equal((await call("/admin/events/read", { method: "POST", token: ADMIN, body: JSON.stringify({}) })).status, 400);
    const tooMany = Array.from({ length: 201 }, (_, i) => `ev_${i}`);
    assert.equal(
      (await call("/admin/events/read", { method: "POST", token: ADMIN, body: JSON.stringify({ ids: tooMany }) })).status,
      400
    );
  });

  it("PrismaEventReadStore inserts with skipDuplicates and looks up only the viewer's reads", async () => {
    const calls: any[] = [];
    const store = new PrismaEventReadStore({
      createMany: async (args) => (calls.push(["createMany", args]), { count: args.data.length }),
      findMany: async (args) => (calls.push(["findMany", args]), [{ eventId: "ev_a" }]),
      deleteMany: async (args) => (calls.push(["deleteMany", args]), { count: 0 }),
    });
    await store.markRead("admin-1", ["ev_a"], new Date("2026-10-09T00:00:00Z"));
    const read = await store.readIds("admin-1", ["ev_a", "ev_b"]);
    assert.deepEqual([...read], ["ev_a"]);
    assert.equal(calls[0][1].skipDuplicates, true);
    assert.deepEqual(calls[0][1].data, [{ viewerId: "admin-1", eventId: "ev_a", readAt: new Date("2026-10-09T00:00:00Z") }]);
    assert.deepEqual(calls[1][1].where, { viewerId: "admin-1", eventId: { in: ["ev_a", "ev_b"] } });
    assert.equal((await store.readIds("admin-1", [])).size, 0);
  });
});

describe("POST /client-errors", () => {
  beforeEach(() => {
    resetClientErrorLimitsForTests();
  });

  it("records client.error (scrubbed), accepts text/plain, links the API request id", async () => {
    const events = resetEventsForTests();
    const r = await call("/client-errors", {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({
        kind: "api",
        message: "Request failed for pedro@example.com",
        page: "/doctor?token=abc",
        apiPath: "/doctors/me?x=1",
        status: 500,
        requestId: "srv-req-12345",
        stack: "Error at Bearer abc.def.ghi",
      }),
    });
    assert.equal(r.status, 204);
    const ev = events.all().find((e) => e.type === "client.error")!;
    assert.ok(ev);
    assert.equal(ev.level, "error");
    assert.equal(ev.requestId, "srv-req-12345");
    const dump = JSON.stringify(ev);
    assert.ok(!dump.includes("pedro@example.com"));
    assert.ok(!dump.includes("token=abc"));
    assert.equal(ev.details?.page, "/doctor");
    assert.equal(ev.details?.apiPath, "/doctors/me");
  });

  it("rejects bad bodies and oversize payloads", async () => {
    const bad = await call("/client-errors", { method: "POST", body: JSON.stringify({ kind: "nope" }) });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error.code, "INVALID_CLIENT_ERROR");
    const big = await call("/client-errors", {
      method: "POST",
      body: JSON.stringify({ kind: "error", message: "x".repeat(20000) }),
    });
    assert.equal(big.status, 413);
    assert.equal(big.json.error.code, "PAYLOAD_TOO_LARGE");
  });

  it("is rate-limited per IP", async () => {
    resetEventsForTests();
    const send = () =>
      call("/client-errors", {
        method: "POST",
        headers: { "X-Forwarded-For": "198.51.100.9" },
        body: JSON.stringify({ kind: "error", message: "boom" }),
      });
    for (let i = 0; i < CLIENT_ERRORS_PER_IP; i++) assert.equal((await send()).status, 204);
    const limited = await send();
    assert.equal(limited.status, 429);
    assert.equal(limited.json.error.code, "RATE_LIMITED");
    assert.ok(limited.headers.get("retry-after"));
  });
});

describe("/health", () => {
  it("reports version (RAILWAY_GIT_COMMIT_SHA), uptime and data mode", async () => {
    const prev = process.env.RAILWAY_GIT_COMMIT_SHA;
    process.env.RAILWAY_GIT_COMMIT_SHA = "abcdef1234567890";
    try {
      const r = await call("/health");
      assert.equal(r.status, 200);
      assert.equal(r.json.version, "abcdef1");
      assert.equal(r.json.commit, "abcdef1234567890");
      assert.equal(typeof r.json.uptimeSeconds, "number");
      assert.equal(r.json.dataMode, "fake");
      assert.ok("mail" in r.json && "googleCalendar" in r.json && "billingMode" in r.json && "geocoder" in r.json);
      assert.ok(r.headers.get("x-request-id"));
    } finally {
      if (prev === undefined) delete process.env.RAILWAY_GIT_COMMIT_SHA;
      else process.env.RAILWAY_GIT_COMMIT_SHA = prev;
    }
  });
});

describe("build commit (truthful /health)", () => {
  it("prefers the commit recorded at build time over a hand-set (possibly stale) GIT_COMMIT_SHA", () => {
    const prev = { r: process.env.RAILWAY_GIT_COMMIT_SHA, g: process.env.GIT_COMMIT_SHA };
    delete process.env.RAILWAY_GIT_COMMIT_SHA;
    process.env.GIT_COMMIT_SHA = "3cfd504ddd3c2aaa8a0d02d0d9b7962eeeefe16a";
    try {
      const build = "1111111222222233333334444444555555566666";
      assert.deepEqual(getCommitInfo(build), { sha: build, source: "build" });
      assert.deepEqual(getCommitInfo(null), { sha: "3cfd504ddd3c2aaa8a0d02d0d9b7962eeeefe16a", source: "env" });
      delete process.env.GIT_COMMIT_SHA;
      assert.deepEqual(getCommitInfo(null), { sha: null, source: null });
    } finally {
      if (prev.r !== undefined) process.env.RAILWAY_GIT_COMMIT_SHA = prev.r;
      if (prev.g === undefined) delete process.env.GIT_COMMIT_SHA;
      else process.env.GIT_COMMIT_SHA = prev.g;
    }
  });

  it("version is never a bare 'dev' when the image recorded a source hash (QA: /health showed 'dev' in prod)", () => {
    const hash = "7c58d81cbad7738e0ba648d2567be59d4c45929ba8c56346131993809174c361";
    assert.equal(versionLabel(null, hash), "src-7c58d81cbad7");
    assert.equal(versionLabel("1263c82067c35eb1c90a9fb7332b1f2309c34dda", hash), "1263c82");
    assert.equal(versionLabel(null, null), "dev");
  });

  it("source-hash.cjs --find maps a /health sourceHash back to git commits", async () => {
    const { join } = await import("node:path");
    const { execFileSync } = await import("node:child_process");
    const root = join(__dirname, "..", "..", "..", "..");
    let head: string;
    try {
      head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root }).toString().trim();
    } catch {
      return; // not a git checkout (e.g. Docker build context)
    }
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require(join(root, "apps/api/source-hash.cjs")) as {
      sourceHash: (r?: string) => string;
      sourceHashAtCommit: (c: string, r?: string) => string;
      findCommits: (h: string, ref?: string, max?: number, r?: string) => string[];
    };
    const atHead = mod.sourceHashAtCommit(head, root);
    assert.match(atHead, /^[0-9a-f]{64}$/);
    const dirty = execFileSync("git", ["status", "--porcelain", "--", "apps/api/src", "apps/api/prisma", "packages/shared/src", "apps/api/package.json", "packages/shared/package.json", "package-lock.json"], { cwd: root }).toString().trim();
    if (!dirty) assert.equal(atHead, mod.sourceHash(root), "git-object hash equals the working-tree hash");
    const found = mod.findCommits(atHead, head, 50, root);
    assert.equal(found[0], head);
  });

  it("Dockerfiles record the source hash (+ commit build arg); the hash is deterministic and ignores tests", async () => {
    const { readFileSync, writeFileSync, mkdtempSync, mkdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const root = join(__dirname, "..", "..", "..", "..");
    for (const f of ["Dockerfile", "deploy/instacloud/Dockerfile"]) {
      const d = readFileSync(join(root, f), "utf8");
      assert.match(d, /node apps\/api\/source-hash\.cjs > apps\/api\/dist\/BUILD_SOURCE_HASH/, f);
      assert.match(d, /apps\/api\/dist\/BUILD_COMMIT/, f);
    }
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { sourceHash } = require(join(root, "apps/api/source-hash.cjs")) as { sourceHash: (r?: string) => string };
    const tmp = mkdtempSync(join(tmpdir(), "srchash-"));
    mkdirSync(join(tmp, "apps/api/src/__tests__"), { recursive: true });
    mkdirSync(join(tmp, "packages/shared/src"), { recursive: true });
    writeFileSync(join(tmp, "apps/api/src/a.ts"), "export const a = 1;\n");
    writeFileSync(join(tmp, "packages/shared/src/b.ts"), "export const b = 2;\n");
    writeFileSync(join(tmp, "package-lock.json"), "{}");
    const h1 = sourceHash(tmp);
    assert.match(h1, /^[0-9a-f]{64}$/);
    writeFileSync(join(tmp, "apps/api/src/__tests__/x.test.ts"), "test");
    assert.equal(sourceHash(tmp), h1, "tests are not part of the image");
    writeFileSync(join(tmp, "apps/api/src/a.ts"), "export const a = 2;\n");
    assert.notEqual(sourceHash(tmp), h1);
  });
});

describe("PrismaEventRepository (Step 16 DB mode)", () => {
  function fakeTable() {
    const rows: Array<Record<string, unknown>> = [];
    const calls: Array<{ op: string; args: any }> = [];
    const table: EventLogDelegate = {
      async create(args) {
        calls.push({ op: "create", args });
        rows.push(args.data);
        return args.data;
      },
      async findMany(args) {
        calls.push({ op: "findMany", args });
        return rows.slice().reverse();
      },
      async count(args) {
        calls.push({ op: "count", args });
        return rows.length;
      },
      async findFirst(args) {
        calls.push({ op: "findFirst", args });
        return rows[rows.length - 1] ?? null;
      },
      async deleteMany(args) {
        calls.push({ op: "deleteMany", args });
        return { count: 2 };
      },
    };
    return { table, rows, calls };
  }

  it("writes rows, builds filters, prunes > 90 days", async () => {
    const { table, rows, calls } = fakeTable();
    const repo = new PrismaEventRepository(table);
    setEventRepository(repo);
    try {
      recordEvent({ type: "booking.created", summary: "db", doctorId: "doc-1", requestId: "r-db-1" });
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(rows.length, 1);
      assert.equal(rows[0].type, "booking.created");
      assert.ok(rows[0].createdAt instanceof Date);

      const page = await repo.query({ levels: ["error"], type: "payment.", q: "x", from: new Date(0), pageSize: 10, page: 2 });
      const fm = calls.find((c) => c.op === "findMany")!.args;
      assert.deepEqual(fm.where.level, { in: ["error"] });
      assert.deepEqual(fm.where.type, { startsWith: "payment." });
      assert.equal(fm.skip, 10);
      assert.equal(fm.take, 10);
      assert.deepEqual(fm.orderBy, { createdAt: "desc" });
      assert.equal(page.items[0].summary, "db");

      const now = new Date("2026-12-31T00:00:00.000Z");
      assert.equal(await pruneOldEvents(now), 2);
      const del = calls.find((c) => c.op === "deleteMany")!.args;
      assert.equal(del.where.createdAt.lt.toISOString(), new Date(now.getTime() - 90 * 86400000).toISOString());
    } finally {
      resetEventsForTests();
    }
  });

  it("falls back to memory when the DB fails", async () => {
    const broken: EventLogDelegate = {
      create: async () => {
        throw new Error("db down");
      },
      findMany: async () => {
        throw new Error("db down");
      },
      count: async () => {
        throw new Error("db down");
      },
      findFirst: async () => {
        throw new Error("db down");
      },
      deleteMany: async () => ({ count: 0 }),
    };
    const repo = new PrismaEventRepository(broken);
    setEventRepository(repo);
    try {
      recordEvent({ type: "mail.failed", summary: "kept" });
      await new Promise((r) => setTimeout(r, 10));
      const page = await repo.query({});
      assert.equal(page.items[0].summary, "kept");
    } finally {
      resetEventsForTests();
    }
  });
});

describe("combined /doctor login portal", () => {
  it("a doctor's email probing admin login is not recorded as an admin failure", async () => {
    const events = resetEventsForTests();
    resetLoginFailEventsForTests();
    const r = await call("/auth/admin/login", {
      method: "POST",
      body: JSON.stringify({ username: "maria.fernandez@example.com", password: "password123" }),
    });
    assert.equal(r.status, 401);
    assert.equal(events.all().filter((e) => e.type === "auth.login_failed").length, 0);
    const a = await call("/auth/admin/login", { method: "POST", body: JSON.stringify({ username: "admin", password: "wrong" }) });
    assert.equal(a.status, 401);
    assert.equal(events.all().filter((e) => e.type === "auth.login_failed").length, 1);
  });

  it("admin login accepts the username with any capitalization ('Admin' from a phone keyboard)", async () => {
    const r = await call("/auth/admin/login", {
      method: "POST",
      body: JSON.stringify({ username: getAdminUsername().toUpperCase().slice(0, 1) + getAdminUsername().slice(1), password: getAdminPassword() }),
    });
    assert.equal(r.status, 200);
    assert.ok(r.json.token);
  });
});
