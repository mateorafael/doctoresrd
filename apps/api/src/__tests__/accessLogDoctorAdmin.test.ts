/**
 * "Accesos al expediente": doctors (same gate as the record) and admins can read who opened a patient's
 * record — the same data/shape the patient sees in "Quién vio mi historial". Read-only, itself not logged.
 */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { DEMO_PATIENT_CEDULA, resetAccountsForTests } from "../data/accountStore";
import { MemoryAccessLogRepository, resetAccessLogForTests } from "../data/accessLog";
import { resetRecordStoreForTests } from "../data/recordStore";
import { resetPatientTagHistoryForTests } from "../data/patientTagHistory";
import { getDoctor } from "../data/fake";
import { resetAllRateLimitsForTests } from "../services/rateLimit";

type Res = { status: number; body: any };
let server: Server;
let base = "";
let log: MemoryAccessLogRepository;

async function call(path: string, token?: string, json?: unknown): Promise<Res> {
  const res = await fetch(`${base}${path}`, {
    method: json !== undefined ? "POST" : "GET",
    headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: json !== undefined ? JSON.stringify(json) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const doctorToken = (id: string) => signToken({ sub: id, role: "doctor", email: `${id}@example.com` });
const admin = signToken({ sub: "admin", role: "admin", email: "admin" });
const lookup = (t: string) => call("/patients/lookup", t, { cedula: DEMO_PATIENT_CEDULA });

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
  resetAllRateLimitsForTests();
  resetAccountsForTests();
  log = resetAccessLogForTests() as MemoryAccessLogRepository;
  resetRecordStoreForTests();
  resetPatientTagHistoryForTests();
});

describe("doctor: GET /patients/:id/access-log", () => {
  it("lists every doctor's access (incl. the other doctor), read-only, no private metadata, itself not logged", async () => {
    const other = getDoctor("doc-2")!;
    const saved = other.verificationStatus;
    other.verificationStatus = "verified";
    try {
      const t1 = doctorToken("doc-1");
      const t2 = doctorToken("doc-2");
      const p = (await lookup(t1)).body;
      assert.ok(p.id);
      assert.equal((await call(`/patients/${p.id}/record`, t1)).status, 200);
      await lookup(t2);
      assert.equal((await call(`/patients/${p.id}/record`, t2)).status, 200);
      const before = log.all().length;

      for (const t of [t1, t2]) {
        const r = await call(`/patients/${p.id}/access-log`, t);
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const actors = new Set((r.body.items as any[]).map((i) => i.actorId));
        assert.ok(actors.has("doc-1") && actors.has("doc-2"));
        assert.ok(r.body.total >= 4);
        for (const i of r.body.items) {
          assert.ok(i.actorName && i.actorType && i.action && i.createdAt);
          for (const k of ["ipHash", "userAgent", "ip", "patientCedula", "patientName"]) assert.ok(!(k in i), k);
        }
      }
      assert.equal(log.all().length, before, "reading the access log writes nothing");

      const page = await call(`/patients/${p.id}/access-log?pageSize=2&page=2`, t1);
      assert.equal(page.body.items.length, 2);
      assert.equal(page.body.page, 2);
      assert.equal(page.body.pageSize, 2);
    } finally {
      other.verificationStatus = saved;
    }
  });

  it("needs the same access as the record: lookup first, doctor role, valid session", async () => {
    const t1 = doctorToken("doc-1");
    const id = (await lookup(doctorToken("doc-2"))).body?.id ?? "pat-1";
    // doc-1 hasn't looked the patient up
    assert.equal((await call(`/patients/${id}/access-log`, t1)).status, 403);
    assert.equal((await call(`/patients/${id}/access-log`)).status, 401);
    const pat = signToken({ sub: id, role: "patient", email: "x@example.com" });
    assert.equal((await call(`/patients/${id}/access-log`, pat)).status, 403);
    assert.equal((await call(`/patients/${id}/access-log`, admin)).status, 403);
    await lookup(t1);
    assert.equal((await call(`/patients/${id}/access-log`, t1)).status, 200);
    assert.equal((await call(`/patients/nope/access-log`, t1)).status, 404);
  });
});

describe("admin: GET /admin/users/patient/:id/access-log", () => {
  it("returns the same view for any patient; admin only; 404 unknown", async () => {
    const t1 = doctorToken("doc-1");
    const p = (await lookup(t1)).body;
    await call(`/patients/${p.id}/record`, t1);
    const r = await call(`/admin/users/patient/${p.id}/access-log`, admin);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.items.some((i: any) => i.actorId === "doc-1" && i.action === "record.view"));
    assert.ok(!("ipHash" in r.body.items[0]));
    assert.equal((await call(`/admin/users/patient/${p.id}/access-log`)).status, 401);
    assert.equal((await call(`/admin/users/patient/${p.id}/access-log`, t1)).status, 403);
    assert.equal((await call(`/admin/users/patient/nope/access-log`, admin)).status, 404);
  });
});
