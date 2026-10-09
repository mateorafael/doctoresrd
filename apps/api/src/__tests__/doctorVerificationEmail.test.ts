/** Item 4: doctors are emailed the exequátur decision (with the rejection reason). */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, afterEach, before, describe, it } from "node:test";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { registerDoctorUser } from "../data/authStore";
import { getDoctor } from "../data/fake";
import { buildDoctorVerificationEmail } from "../services/doctorVerificationEmails";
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
  return registerDoctorUser({ email: `verif-${Date.now()}-${n}@example.com`, password: "Clave-segura-2026", name: `Dra. Verif ${n}` });
}

const tick = () => new Promise((r) => setTimeout(r, 50));

describe("doctor exequátur decision emails", () => {
  it("approve: emails the doctor with the expiry date", async () => {
    mailOn();
    const doc = await newDoctor();
    const r = await call(`/admin/verifications/${doc.id}`, { method: "PATCH", token: admin, json: { action: "approve" } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await tick();
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0]!.to, [doc.email]);
    assert.match(sent[0]!.subject, /exequátur fue verificado/);
    assert.match(sent[0]!.text, /vence el/);
  });

  it("reject: requires a reason and emails it", async () => {
    mailOn();
    const doc = await newDoctor();
    let r = await call(`/admin/verifications/${doc.id}`, { method: "PATCH", token: admin, json: { action: "reject" } });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "NOTE_REQUIRED");
    r = await call(`/admin/verifications/${doc.id}`, { method: "PATCH", token: admin, json: { action: "reject", note: "x".repeat(501) } });
    assert.equal(r.body.code, "INVALID_NOTE");
    await tick();
    assert.equal(sent.length, 0);
    r = await call(`/admin/verifications/${doc.id}`, { method: "PATCH", token: admin, json: { action: "reject", note: "El número no aparece   en el registro <b>" } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(getDoctor(doc.id)!.verificationStatus, "rejected");
    await tick();
    assert.equal(sent.length, 1);
    assert.match(sent[0]!.subject, /no fue aprobada/);
    assert.match(sent[0]!.text, /Nota del equipo de DoctoresRD: El número no aparece en el registro <b>/);
    assert.match(sent[0]!.text, /Exequátur inválido o ilegible/);
    assert.match(sent[0]!.text, /Foto o identidad no verificable/);
    assert.match(sent[0]!.text, /\/doctor#verification/);
    assert.ok(sent[0]!.html!.includes("<li>Documento vencido.</li>"), "reasons listed in HTML");
    assert.ok(sent[0]!.html!.includes("&lt;b&gt;"), "reason is HTML-escaped");
  });

  it("mail not configured: decision still succeeds", async () => {
    const doc = await newDoctor();
    const r = await call(`/admin/verifications/${doc.id}`, { method: "PATCH", token: admin, json: { action: "reject", note: "Faltan datos" } });
    assert.equal(r.status, 200);
    await tick();
    assert.equal(sent.length, 0);
  });

  it("builder includes the exequátur number and link", () => {
    const m = buildDoctorVerificationEmail({ to: "d@example.com", name: "Dra. X", action: "reject", exequaturNumber: "123-45", note: "No coincide" });
    assert.match(m.text, /exequátur 123-45/);
    assert.match(m.text, /\/doctor/);
    assert.equal(m.tag, "doctor_rejected");
  });

  it("builder without a note: lists the common reasons, no note block", () => {
    const m = buildDoctorVerificationEmail({ to: "d@example.com", name: "Dr. Y", action: "reject" });
    assert.match(m.subject, /no fue aprobada/);
    for (const r of ["Exequátur inválido o ilegible", "no coincide con el nombre", "Documento vencido", "Datos incompletos", "especialidad no coincide", "Foto o identidad no verificable"]) {
      assert.match(m.text, new RegExp(r));
    }
    assert.ok(!m.text.includes("Nota del equipo"));
    assert.match(m.text, /Solicitar de nuevo: .*\/doctor#verification/);
  });
});
