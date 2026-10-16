/** Términos de uso + Política de privacidad: required on every sign-up path, stored, re-accept on version change. */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, afterEach, before, describe, it } from "node:test";
import { LEGAL_VERSION } from "@doctoresrd/shared";
import { createApp } from "../app";
import { findPatientByEmail, facilities, getPatient } from "../data/accountStore";
import { findDoctorCredByEmail } from "../data/authStore";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { signToken } from "../middleware/auth";

let server: Server;
let base = "";
let ipN = 10;

async function call(path: string, init: { method?: string; token?: string; json?: unknown } = {}) {
  ipN += 1;
  const res = await fetch(`${base}${path}`, {
    method: init.method ?? (init.json !== undefined ? "POST" : "GET"),
    headers: {
      "x-forwarded-for": `198.51.100.${ipN % 250}`,
      ...(init.json !== undefined ? { "content-type": "application/json" } : {}),
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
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
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
afterEach(() => resetAllRateLimitsForTests());

const PW = "Clave-segura-2026";
const stamp = Date.now().toString(36);

describe("terms acceptance on sign-up", () => {
  const cases: Array<[string, string, Record<string, unknown>]> = [
    ["doctor", "/auth/doctor/register", { email: `t-doc-${stamp}@example.com`, password: PW, name: "Dra. Términos" }],
    ["patient", "/auth/patient/register", { email: `t-pat-${stamp}@example.com`, password: PW, name: "Paciente Términos", cedula: "40233333333" }],
    ["pharmacy", "/auth/pharmacy/register", { email: `t-far-${stamp}@example.com`, password: PW, name: "Farmacia T", address: "C/ 1", phone: "809-555-1000", rnc: "101123456", licenseNumber: "LIC-T" }],
    ["laboratory", "/auth/laboratory/register", { email: `t-lab-${stamp}@example.com`, password: PW, name: "Lab T", address: "C/ 1", phone: "809-555-1000", rnc: "101123456", licenseNumber: "LAB-T" }],
  ];
  for (const [role, path, body] of cases) {
    it(`${role}: refused without the checkbox, outdated version → 409, accepted → stored`, async () => {
      let r = await call(path, { json: body });
      assert.equal(r.status, 400, JSON.stringify(r.body));
      assert.equal(r.body.code, "TERMS_REQUIRED");
      r = await call(path, { json: { ...body, acceptTerms: "true" } });
      assert.equal(r.body.code, "TERMS_REQUIRED", "only a real boolean true counts");
      r = await call(path, { json: { ...body, acceptTerms: true, termsVersion: "2000-01-01" } });
      assert.equal(r.status, 409);
      assert.equal(r.body.code, "TERMS_OUTDATED");
      r = await call(path, { json: { ...body, acceptTerms: true, termsVersion: LEGAL_VERSION } });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const email = String(body.email);
      const holder =
        role === "doctor"
          ? findDoctorCredByEmail(email)
          : role === "patient"
            ? findPatientByEmail(email)
            : facilities.find((f) => f.email === email && f.kind === role);
      assert.equal(holder?.termsVersion, LEGAL_VERSION);
      assert.ok(holder?.termsAcceptedAt && Date.now() - Date.parse(holder.termsAcceptedAt) < 60_000);

      const t = await call("/auth/terms", { token: r.body.token });
      assert.equal(t.status, 200);
      assert.equal(t.body.accepted, true);
      assert.equal(t.body.version, LEGAL_VERSION);
    });
  }
});

describe("re-accept when the version changes", () => {
  it("old version → accepted:false; POST /auth/terms/accept stores the new one", async () => {
    const reg = await call("/auth/patient/register", {
      json: { email: `t-re-${stamp}@example.com`, password: PW, name: "Paciente Re", cedula: "40244444444", acceptTerms: true },
    });
    assert.equal(reg.status, 201, JSON.stringify(reg.body));
    const p = getPatient(reg.body.patient.id)!;
    p.termsVersion = "2026-01-01";
    let t = await call("/auth/terms", { token: reg.body.token });
    assert.equal(t.body.accepted, false);
    assert.equal(t.body.acceptedVersion, "2026-01-01");
    let a = await call("/auth/terms/accept", { token: reg.body.token, json: {} });
    assert.equal(a.status, 400);
    a = await call("/auth/terms/accept", { token: reg.body.token, json: { acceptTerms: true, termsVersion: LEGAL_VERSION } });
    assert.equal(a.status, 200);
    t = await call("/auth/terms", { token: reg.body.token });
    assert.equal(t.body.accepted, true);
    assert.equal(p.termsVersion, LEGAL_VERSION);
  });

  it("no token → 401; admin → 403", async () => {
    assert.equal((await call("/auth/terms")).status, 401);
    const admin = signToken({ sub: "admin", role: "admin", email: "admin" });
    assert.equal((await call("/auth/terms", { token: admin })).status, 403);
  });
});

describe("version bump: every role is asked to re-accept, nobody is locked out of logging in", () => {
  const accounts: Array<[string, string, string]> = [
    ["patient", "/auth/patient/login", "paciente@example.com"],
    ["pharmacy", "/auth/pharmacy/login", "farmacia@example.com"],
    ["laboratory", "/auth/laboratory/login", "laboratorio@example.com"],
  ];
  const staleAll = () => {
    for (const p of [findPatientByEmail("paciente@example.com")]) if (p) p.termsVersion = "2026-10-09";
    for (const f of facilities) f.termsVersion = "2026-10-09";
    for (const e of ["luis@example.com", "maria@example.com"]) {
      const c = findDoctorCredByEmail(e);
      if (c) c.termsVersion = "2026-10-09";
    }
  };
  it("the current version is not the previous one", () => {
    assert.notEqual(LEGAL_VERSION, "2026-10-09");
  });
  for (const [role, path, email] of accounts) {
    it(`${role}: login still works with an old version; /auth/terms says accepted:false; accepting clears it`, async () => {
      staleAll();
      const r = await call(path, { json: { email, password: "password123" } });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      let t = await call("/auth/terms", { token: r.body.token });
      assert.equal(t.body.accepted, false);
      assert.equal(t.body.version, LEGAL_VERSION);
      const a = await call("/auth/terms/accept", { token: r.body.token, json: { acceptTerms: true, termsVersion: LEGAL_VERSION } });
      assert.equal(a.status, 200);
      t = await call("/auth/terms", { token: r.body.token });
      assert.equal(t.body.accepted, true);
    });
  }
  it("doctor: login works with an old version; gate status false then true", async () => {
    staleAll();
    const cred = findDoctorCredByEmail("luis@example.com");
    if (!cred) return; // demo doctors only exist in seeded mode
    const r = await call("/auth/doctor/login", { json: { email: "luis@example.com", password: "password123" } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await call("/auth/terms", { token: r.body.token })).body.accepted, false);
    assert.equal((await call("/auth/terms/accept", { token: r.body.token, json: { acceptTerms: true, termsVersion: LEGAL_VERSION } })).status, 200);
    assert.equal((await call("/auth/terms", { token: r.body.token })).body.accepted, true);
  });
});
