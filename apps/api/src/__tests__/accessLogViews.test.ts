/** Item 3: admin audit screen + patient "Quién vio mi historial". */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { registerPatient } from "../data/accountStore";
import { MemoryAccessLogRepository, resetAccessLogForTests } from "../data/accessLog";
import { drDayStart } from "../routes/accessLogViews";
import { resetAllRateLimitsForTests } from "../services/rateLimit";

const admin = signToken({ sub: "admin", role: "admin", email: "admin" });
let server: Server;
let base = "";
let log: MemoryAccessLogRepository;

async function get(path: string, token?: string) {
  const res = await fetch(`${base}${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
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
  resetAccessLogForTests();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
beforeEach(() => {
  log = resetAccessLogForTests() as MemoryAccessLogRepository;
  resetAllRateLimitsForTests();
});

let n = 0;
async function patient() {
  n += 1;
  const cedula = `0${String(Date.now()).slice(-8)}${n}`.padEnd(11, "7").slice(0, 11);
  const p = await registerPatient({
    email: `audit-${Date.now()}-${n}@example.com`,
    cedula,
    password: "Clave-segura-2026",
    name: `Paciente Audit ${n}`,
    phone: null,
    birthDate: null,
  });
  return { p, token: signToken({ sub: p.id, role: "patient", email: p.email ?? "" }) };
}

describe("admin access log", () => {
  it("requires admin", async () => {
    assert.equal((await get("/admin/access-log")).status, 401);
    const { token } = await patient();
    assert.equal((await get("/admin/access-log", token)).status, 403);
  });

  it("filters by cédula / actor / action / date, paginates, and logs the viewing itself", async () => {
    const a = await patient();
    const b = await patient();
    await log.append({ actorType: "doctor", actorId: "doc-1", patientId: a.p.id, action: "patient.lookup", now: new Date("2026-10-01T15:00:00Z") });
    await log.append({ actorType: "doctor", actorId: "doc-1", patientId: a.p.id, action: "record.view", now: new Date("2026-10-02T15:00:00Z") });
    await log.append({ actorType: "pharmacy", actorId: "fac-1", patientId: a.p.id, action: "prescription.fulfill", now: new Date("2026-10-03T15:00:00Z") });
    await log.append({ actorType: "doctor", actorId: "doc-2", patientId: b.p.id, action: "record.view", now: new Date("2026-10-03T16:00:00Z") });

    let r = await get(`/admin/access-log?cedula=${a.p.cedula}`, admin);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    // 3 rows for A + the admin.audit_view row just written for A.
    assert.equal(r.body.total, 4);
    assert.equal(r.body.items[0].action, "admin.audit_view");
    assert.equal(r.body.items[1].action, "prescription.fulfill");
    assert.equal(r.body.items[1].patientName, a.p.name);
    assert.ok(r.body.items.find((x: { actorType: string }) => x.actorType === "doctor").actorName);

    r = await get(`/admin/access-log?actorType=doctor&action=record.view`, admin);
    assert.equal(r.body.total, 2);
    r = await get(`/admin/access-log?actorId=doc-2`, admin);
    assert.equal(r.body.total, 1);
    // DR day 2026-10-02 only.
    r = await get(`/admin/access-log?from=2026-10-02&to=2026-10-02`, admin);
    assert.deepEqual(r.body.items.map((x: { action: string }) => x.action), ["record.view"]);
    // Pagination.
    r = await get(`/admin/access-log?pageSize=2&page=2&actorType=doctor`, admin);
    assert.equal(r.body.page, 2);
    assert.equal(r.body.items.length, 1);
    assert.equal(r.body.total, 3);

    const views = log.all().filter((x) => x.action === "admin.audit_view");
    assert.equal(views.length, 5, "every viewing is logged");
    assert.equal(views[0]!.patientId, a.p.id);
    assert.ok(!views[0]!.entity!.includes(a.p.cedula!), "the cédula itself isn't copied into the log entity");
  });

  it("unknown cédula → empty page; bad filters → 400", async () => {
    const r = await get(`/admin/access-log?cedula=00100000001`, admin);
    assert.equal(r.status, 200);
    assert.equal(r.body.total, 0);
    assert.equal((await get(`/admin/access-log?cedula=123`, admin)).body.code, "INVALID_CEDULA");
    assert.equal((await get(`/admin/access-log?action=nope`, admin)).body.code, "INVALID_ACTION");
    assert.equal((await get(`/admin/access-log?actorType=nope`, admin)).body.code, "INVALID_ACTOR_TYPE");
    assert.equal((await get(`/admin/access-log?from=10/02/2026`, admin)).body.code, "INVALID_DATE");
  });

  it("fails closed when the viewing can't be logged", async () => {
    const real = log;
    resetAccessLogForTests({
      storage: "memory",
      async append() {
        throw new Error("db down");
      },
      lookupHistory: real.lookupHistory.bind(real),
      forPatient: real.forPatient.bind(real),
      hasLookedUp: real.hasLookedUp.bind(real),
      search: real.search.bind(real),
    });
    assert.equal((await get(`/admin/access-log`, admin)).status, 503);
  });
});

describe("patient: quién vio mi historial", () => {
  it("lists others' accesses (names, institution, action, time) and excludes my own views and other patients", async () => {
    const a = await patient();
    const b = await patient();
    await log.append({ actorType: "patient", actorId: a.p.id, patientId: a.p.id, action: "record.view" });
    await log.append({ actorType: "doctor", actorId: "doc-1", patientId: a.p.id, action: "record.view" });
    await log.append({ actorType: "laboratory", actorId: "fac-x", patientId: a.p.id, action: "record.add" });
    await log.append({ actorType: "doctor", actorId: "doc-1", patientId: b.p.id, action: "record.view" });
    const r = await get("/patients/me/access-log", a.token);
    assert.equal(r.status, 200);
    assert.equal(r.body.total, 2);
    assert.deepEqual(r.body.items.map((x: { actorType: string }) => x.actorType), ["laboratory", "doctor"]);
    assert.equal(r.body.items[1].actorName.length > 0, true);
    assert.equal(r.body.items[0].actorName, "Laboratorio");
    assert.equal(r.body.items[0].patientCedula, undefined, "no patient columns on the patient view");
    assert.ok(r.body.items[0].createdAt);
    assert.equal(log.all().length, 4, "the patient's own viewing of this list isn't logged as a record access");
  });

  it("other roles can't use it", async () => {
    const doc = signToken({ sub: "doc-1", role: "doctor", email: "d@example.com" });
    assert.equal((await get("/patients/me/access-log", doc)).status, 403);
  });

  it("drDayStart: DR midnight", () => {
    assert.equal(drDayStart("2026-10-02")!.toISOString(), "2026-10-02T04:00:00.000Z");
    assert.equal(drDayStart("x"), null);
  });
});
