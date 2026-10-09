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
import { registerPatient } from "../data/accountStore";
import { resetMailHttpClient, setMailHttpClient } from "../services/mail";
import { resetAllRateLimitsForTests } from "../services/rateLimit";

const admin = signToken({ sub: "admin", role: "admin", email: "admin" });
const savedEnv = { RESEND_API_KEY: process.env.RESEND_API_KEY, MAIL_FROM: process.env.MAIL_FROM };
let server: Server;
let base = "";
let n = 0;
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
  return { status: res.status, body: text ? JSON.parse(text) : null };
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

  it("mail not configured: returns the link to share (no 'fake' wording)", async () => {
    mailOff();
    const doc = await newDoctor();
    const r = await call(`/admin/doctors/${doc.id}/password-reset`, { token: admin, json: {} });
    assert.equal(r.status, 200);
    assert.equal(r.body.emailed, false);
    assert.equal(r.body.reason, "not_configured");
    assert.match(r.body.resetUrl, /resetToken=/);
    assert.ok(!/fake/i.test(JSON.stringify(r.body)));
  });

  it("sending fails: falls back to the link", async () => {
    mailOn(403);
    const doc = await newDoctor();
    const r = await call(`/admin/doctors/${doc.id}/password-reset`, { token: admin, json: {} });
    assert.equal(r.body.emailed, false);
    assert.equal(r.body.reason, "send_failed");
    assert.match(r.body.resetUrl, /resetToken=/);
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

  it("admins only", async () => {
    const doc = await newDoctor();
    const r = await call(`/admin/doctors/${doc.id}/password-reset`, { token: signToken({ sub: doc.id, role: "doctor", email: doc.email ?? "" }), json: {} });
    assert.ok([401, 403].includes(r.status));
  });
});
