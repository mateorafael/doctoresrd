/**
 * Admin "restablecer contraseña": emails the link when mail is configured; returns
 * it to the admin (resetUrl) only when mail isn't configured or sending failed.
 */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, afterEach, before, describe, it } from "node:test";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { registerDoctorUser } from "../data/authStore";
import { DEMO_LAB_EMAIL, DEMO_PHARMACY_EMAIL, registerPatient } from "../data/accountStore";
import { MemoryAccessLogRepository, resetAccessLogForTests, type AccessLogRepository } from "../data/accessLog";
import { resetMailHttpClient, setMailHttpClient } from "../services/mail";
import { resetAllRateLimitsForTests } from "../services/rateLimit";

const admin = signToken({ sub: "admin", role: "admin", email: "admin" });
const savedEnv = { RESEND_API_KEY: process.env.RESEND_API_KEY, MAIL_FROM: process.env.MAIL_FROM };
let server: Server;
let base = "";
let n = 0;
let accessLog = resetAccessLogForTests() as MemoryAccessLogRepository;
let sent: Array<{ to: string[]; subject: string; text: string; html?: string }> = [];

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
  return { status: res.status, body: text ? JSON.parse(text) : null, text };
}

function mailOn(status = 200) {
  process.env.RESEND_API_KEY = "re_test_key";
  process.env.MAIL_FROM = "DoctoresRD <citas@doctoresrd.com>";
  setMailHttpClient({
    fetch: (async (_url: unknown, init?: { body?: unknown }) => {
      if (status === 200) sent.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify(status === 200 ? { id: "em_1" } : { name: "validation_error" }), { status });
    }) as typeof fetch,
  });
}
function mailOff() {
  delete process.env.RESEND_API_KEY;
  delete process.env.MAIL_FROM;
}

before(async () => {
  const app = createApp();
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  base = `http://127.0.0.1:${addr.port}`;
});
after(async () => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetMailHttpClient();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
afterEach(() => {
  sent = [];
  accessLog = resetAccessLogForTests() as MemoryAccessLogRepository;
  resetMailHttpClient();
  mailOff();
  resetAllRateLimitsForTests();
});

async function newDoctor() {
  n += 1;
  return registerDoctorUser({ email: `reset-${Date.now()}-${n}@example.com`, password: "Clave-segura-2026", name: `Dra. Reset ${n}` });
}

describe("admin password reset", () => {
  it("mail configured: emails the link to the doctor, the link works, no resetUrl in the response", async () => {
    mailOn();
    const doc = await newDoctor();
    const r = await call(`/admin/doctors/${doc.id}/password-reset`, { token: admin, json: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.emailed, true);
    assert.equal(r.body.resetUrl, undefined, "the link only goes to the user's inbox");
    assert.ok(!/fake/i.test(JSON.stringify(r.body)));
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0]!.to, [doc.email]);
    assert.match(sent[0]!.subject, /Restablece tu contraseña/);
    const token = /resetToken=([0-9a-f]+)/.exec(sent[0]!.text)?.[1];
    assert.ok(token, "link in the email");
    const use = await call("/auth/doctor/password-reset", { json: { token, password: "Nueva-Clave-Segura-9" } });
    assert.equal(use.status, 200, JSON.stringify(use.body));
  });

  it("mail not configured: reports it was NOT sent and never returns the link", async () => {
    mailOff();
    const doc = await newDoctor();
    const r = await call(`/admin/doctors/${doc.id}/password-reset`, { token: admin, json: {} });
    assert.equal(r.status, 200);
    assert.equal(r.body.emailed, false);
    assert.equal(r.body.reason, "not_configured");
    assert.equal(r.body.resetUrl, undefined, "the link is never exposed to the admin");
    assert.doesNotMatch(r.text, /resetToken/);
    assert.ok(!/fake/i.test(JSON.stringify(r.body)));
  });

  it("sending fails: says so, still no link", async () => {
    mailOn(403);
    const doc = await newDoctor();
    const r = await call(`/admin/doctors/${doc.id}/password-reset`, { token: admin, json: {} });
    assert.equal(r.body.emailed, false);
    assert.equal(r.body.reason, "send_failed");
    assert.equal(r.body.resetUrl, undefined);
    assert.doesNotMatch(r.text, /resetToken/);
  });

  it("patients / pharmacies / labs: emailed too", async () => {
    mailOn();
    n += 1;
    const email = `pac-reset-${Date.now()}-${n}@example.com`;
    await registerPatient({ email, cedula: `0${String(Date.now()).slice(-10)}`, password: "Clave-segura-2026", name: "Paciente Reset", phone: null, birthDate: null });
    const r = await call("/admin/accounts/password-reset", { token: admin, json: { accountType: "patient", email } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.emailed, true);
    assert.deepEqual(sent[0]!.to, [email]);
    assert.match(sent[0]!.text, /tipo=paciente&resetToken=/);
  });

  it("Cuentas: doctors by email, emailed, audit-logged, never the link", async () => {
    mailOn();
    const doc = await newDoctor();
    const email = doc.email!;
    const before = accessLog.all().length;
    const r = await call("/admin/accounts/password-reset", { token: admin, json: { accountType: "doctor", email: email.toUpperCase() } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.emailed, true);
    assert.equal(r.body.resetUrl, undefined);
    assert.doesNotMatch(r.text, /resetToken/);
    assert.deepEqual(sent[sent.length - 1]!.to, [email]);
    assert.match(sent[sent.length - 1]!.text, /resetToken=/);
    const rows = accessLog.all().slice(before).filter((x) => x.action === "admin.user_reset");
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.actorType, "admin");
    assert.match(rows[0]!.entity ?? "", new RegExp(`^user:doctor:${doc.id} `));
    assert.ok(!(rows[0]!.entity ?? "").includes(email), "email masked in the audit row");
  });

  it("Cuentas: unknown doctor email → 404; mail off → not sent, no link; every type accepted", async () => {
    mailOn();
    const missing = await call("/admin/accounts/password-reset", { token: admin, json: { accountType: "doctor", email: "nadie@example.com" } });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.code, "ACCOUNT_NOT_FOUND");
    assert.equal((await call("/admin/accounts/password-reset", { token: admin, json: { accountType: "doctor", email: "" } })).status, 404);
    assert.equal((await call("/admin/accounts/password-reset", { token: admin, json: { accountType: "admin", email: "x@example.com" } })).status, 404);
    mailOff();
    const doc = await newDoctor();
    const off = await call("/admin/accounts/password-reset", { token: admin, json: { accountType: "doctor", email: doc.email } });
    assert.equal(off.body.emailed, false);
    assert.equal(off.body.reason, "not_configured");
    assert.doesNotMatch(off.text, /resetToken|resetUrl/);
    for (const kind of ["pharmacy", "laboratory"] as const) {
      mailOn();
      const email = kind === "pharmacy" ? DEMO_PHARMACY_EMAIL : DEMO_LAB_EMAIL;
      const r = await call("/admin/accounts/password-reset", { token: admin, json: { accountType: kind, email } });
      assert.equal(r.body.emailed, true, kind);
      assert.equal(r.body.resetUrl, undefined);
    }
  });

  it("Cuentas / doctor reset: fail closed when the audit log can't be written; non-admins refused", async () => {
    mailOn();
    const doc = await newDoctor();
    const real = accessLog;
    resetAccessLogForTests({
      storage: "memory",
      async append() {
        throw new Error("down");
      },
      lookupHistory: real.lookupHistory.bind(real),
      forPatient: real.forPatient.bind(real),
      hasLookedUp: real.hasLookedUp.bind(real),
      search: real.search.bind(real),
    });
    const before = sent.length;
    const r = await call("/admin/accounts/password-reset", { token: admin, json: { accountType: "doctor", email: doc.email } });
    assert.equal(r.status, 503);
    const r2 = await call(`/admin/doctors/${doc.id}/password-reset`, { token: admin, json: {} });
    assert.equal(r2.status, 503);
    assert.equal(sent.length, before, "nothing was emailed");
    resetAccessLogForTests(real);
    const ptoken = signToken({ sub: doc.id, role: "doctor", email: doc.email ?? "" });
    assert.ok([401, 403].includes((await call("/admin/accounts/password-reset", { token: ptoken, json: { accountType: "doctor", email: doc.email } })).status));
  });

  it("admins only", async () => {
    const doc = await newDoctor();
    const r = await call(`/admin/doctors/${doc.id}/password-reset`, { token: signToken({ sub: doc.id, role: "doctor", email: doc.email ?? "" }), json: {} });
    assert.ok([401, 403].includes(r.status));
  });
});
