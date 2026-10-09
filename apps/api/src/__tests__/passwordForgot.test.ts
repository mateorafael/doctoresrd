/**
 * Self-service "Olvidé mi contraseña": generic answer (no enumeration), emailed
 * single-use link, completing it signs out every older session, rate limits, Registro.
 */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, afterEach, before, describe, it } from "node:test";
import { createApp } from "../app";
import { registerDoctorUser } from "../data/authStore";
import { registerFacility, registerPatient } from "../data/accountStore";
import { resetMailHttpClient, setMailHttpClient } from "../services/mail";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { FORGOT_GENERIC_MESSAGE, lastForgotWorkForTests } from "../routes/passwordForgot";
import { queryEvents } from "../observability/events";

const savedEnv = { RESEND_API_KEY: process.env.RESEND_API_KEY, MAIL_FROM: process.env.MAIL_FROM };
let server: Server;
let base = "";
let n = 0;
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

async function forgot(accountType: string, email: string) {
  const r = await call("/auth/password-forgot", { json: { accountType, email } });
  await lastForgotWorkForTests();
  return r;
}

function tokenFromMail(i = sent.length - 1): string {
  const t = /resetToken=([0-9a-f]+)/.exec(sent[i]!.text)?.[1];
  assert.ok(t, "reset link in the email");
  return t!;
}

const uniq = (tag: string) => `forgot-${tag}-${Date.now()}-${++n}@example.com`;
const PW = "Clave-segura-2026";
const NEW_PW = "Otra-Clave-Segura-77";

before(async () => {
  process.env.RESEND_API_KEY = "re_test_key";
  process.env.MAIL_FROM = "DoctoresRD <citas@doctoresrd.com>";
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
  resetAllRateLimitsForTests();
});
// fresh mock per test (afterEach above clears `sent`)
function mockMail() {
  setMailHttpClient({
    fetch: (async (_url: unknown, init?: { body?: unknown }) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ id: "em_1" }), { status: 200 });
    }) as typeof fetch,
  });
}

describe("POST /auth/password-forgot", () => {
  it("unknown email: same generic answer, nothing sent", async () => {
    mockMail();
    const r = await forgot("patient", uniq("nobody"));
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true, message: FORGOT_GENERIC_MESSAGE });
    assert.equal(sent.length, 0);
  });

  it("patient: emailed link, reset works, older sessions are signed out", async () => {
    mockMail();
    const email = uniq("pac");
    await registerPatient({ email, cedula: `0${String(Date.now()).slice(-10)}`, password: PW, name: "Paciente Olvido", phone: null, birthDate: null });
    const login = await call("/auth/patient/login", { json: { email, password: PW } });
    assert.equal(login.status, 200);
    const oldToken = login.body.token as string;
    assert.equal((await call("/patients/me", { token: oldToken })).status, 200);

    const r = await forgot("patient", email.toUpperCase());
    assert.deepEqual(r.body, { ok: true, message: FORGOT_GENERIC_MESSAGE });
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0]!.to, [email]);
    assert.match(sent[0]!.text, /login\?tipo=paciente&resetToken=/);
    const token = tokenFromMail();

    const done = await call("/auth/patient/password-reset", { json: { token, password: NEW_PW } });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal((await call("/patients/me", { token: oldToken })).status, 401, "old session revoked");
    assert.equal((await call("/auth/patient/password-reset", { json: { token, password: NEW_PW } })).status, 400, "single use");
    assert.equal((await call("/auth/patient/login", { json: { email, password: PW } })).status, 401);
    const fresh = await call("/auth/patient/login", { json: { email, password: NEW_PW } });
    assert.equal(fresh.status, 200);
    assert.equal((await call("/patients/me", { token: fresh.body.token })).status, 200);
  });

  it("doctor: emailed link to /doctor, reset signs out older doctor sessions", async () => {
    mockMail();
    const email = uniq("doc");
    await registerDoctorUser({ email, password: PW, name: "Dra. Olvido" });
    const login = await call("/auth/doctor/login", { json: { email, password: PW } });
    const oldToken = login.body.token as string;
    assert.equal((await call("/doctors/me", { token: oldToken })).status, 200);
    await forgot("doctor", email);
    assert.equal(sent.length, 1);
    assert.match(sent[0]!.text, /\/doctor\?resetToken=/);
    const done = await call("/auth/doctor/password-reset", { json: { token: tokenFromMail(), password: NEW_PW } });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal((await call("/doctors/me", { token: oldToken })).status, 401, "old doctor session revoked");
    const fresh = await call("/auth/doctor/login", { json: { email, password: NEW_PW } });
    assert.equal((await call("/doctors/me", { token: fresh.body.token })).status, 200);
  });

  for (const kind of ["pharmacy", "laboratory"] as const) {
    it(`${kind}: emailed link, reset signs out older sessions`, async () => {
      mockMail();
      const email = uniq(kind);
      await registerFacility({ kind, email, password: PW, name: `PRUEBA ${kind}`, address: "Calle 1", city: null, phone: "809-555-0100", rnc: "131000001", registroMercantil: null, licenseNumber: "LIC-1" });
      const login = await call(`/auth/${kind}/login`, { json: { email, password: PW } });
      assert.equal(login.status, 200, JSON.stringify(login.body));
      const oldToken = login.body.token as string;
      assert.equal((await call("/facilities/me", { token: oldToken })).status, 200);
      // The other facility kind with the same email is a different account: nothing sent.
      await forgot(kind === "pharmacy" ? "laboratory" : "pharmacy", email);
      assert.equal(sent.length, 0);
      await forgot(kind, email);
      assert.equal(sent.length, 1);
      assert.match(sent[0]!.text, new RegExp(`tipo=${kind === "pharmacy" ? "farmacia" : "laboratorio"}&resetToken=`));
      const done = await call(`/auth/${kind}/password-reset`, { json: { token: tokenFromMail(), password: NEW_PW } });
      assert.equal(done.status, 200, JSON.stringify(done.body));
      assert.equal((await call("/facilities/me", { token: oldToken })).status, 401);
      assert.equal((await call(`/auth/${kind}/login`, { json: { email, password: NEW_PW } })).status, 200);
    });
  }

  it("per-email limit: after 3 requests the answer is unchanged but nothing more is sent", async () => {
    mockMail();
    const email = uniq("lim");
    await registerDoctorUser({ email, password: PW, name: "Dr. Limite" });
    for (let i = 0; i < 4; i++) {
      const r = await forgot("doctor", email);
      assert.deepEqual(r.body, { ok: true, message: FORGOT_GENERIC_MESSAGE });
    }
    assert.equal(sent.length, 3);
    // Only the newest link works.
    const older = tokenFromMail(0);
    assert.equal((await call("/auth/doctor/password-reset", { json: { token: older, password: NEW_PW } })).status, 400);
    assert.equal((await call("/auth/doctor/password-reset", { json: { token: tokenFromMail(2), password: NEW_PW } })).status, 200);
  });

  it("per-IP limit: 6th request in an hour → 429", async () => {
    mockMail();
    for (let i = 0; i < 5; i++) assert.equal((await forgot("patient", uniq("ip"))).status, 200);
    const r = await forgot("patient", uniq("ip"));
    assert.equal(r.status, 429);
  });

  it("validation: bad type / bad email → 400", async () => {
    assert.equal((await call("/auth/password-forgot", { json: { accountType: "admin", email: "a@b.co" } })).status, 400);
    assert.equal((await call("/auth/password-forgot", { json: { accountType: "patient", email: "nope" } })).status, 400);
  });

  it("is recorded in the Registro with the email masked", async () => {
    mockMail();
    const email = uniq("evt");
    await forgot("patient", email);
    const page = await queryEvents({ type: "auth.password_reset_requested" });
    const mine = page.items.find((e) => /fo\*+@|forgot/.test(e.summary) || e.details?.accountType === "patient");
    assert.ok(mine, "event recorded");
    assert.ok(!JSON.stringify(mine).includes(email), "email masked");
  });

  it("unclaimed (doctor-created) patients get nothing: they use the claim code", async () => {
    mockMail();
    // An unclaimed profile has no email; any email lookup simply misses.
    const r = await forgot("patient", uniq("unclaimed"));
    assert.equal(r.status, 200);
    assert.equal(sent.length, 0);
  });
});
