/** Auxiliares B1: bitácora (hash chain), notificaciones, seguridad base, flag. */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { getDoctor } from "../data/fake";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { resetMailHttpClient, setMailHttpClient } from "../services/mail";
import { resetEventsForTests } from "../observability/events";
import {
  audit,
  buildActorSnapshot,
  MemoryAuditRepository,
  setAuditRepositoryForTests,
  verifyAudit,
  type AuditRepository,
} from "../auxiliares/audit";
import { canonicalJson } from "../auxiliares/canonical";
import { maskCedula3 } from "../auxiliares/mask";
import { blindIndex } from "../auxiliares/blindIndex";
import { encryptField, decryptField } from "../auxiliares/fieldEncrypt";
import { can } from "../auxiliares/can";
import { sessionExpired, staffSessionPolicy } from "../auxiliares/security";
import {
  MemoryNotificationRepository,
  notify,
  processEmailOutbox,
  setNotificationRepositoryForTests,
} from "../auxiliares/notifications";
import { snapshotFor } from "../auxiliares/routes";

const doc1 = signToken({ sub: "doc-1", role: "doctor", email: "d1@x.com" });
const doc2 = signToken({ sub: "doc-2", role: "doctor", email: "d2@x.com" });
const pharm = signToken({ sub: "fac-1", role: "pharmacy", email: "f@x.com" });
const patient = signToken({ sub: "pat-1", role: "patient", email: "p@x.com" });

async function listen(): Promise<{ server: Server; base: string }> {
  const app = createApp();
  const server: Server = await new Promise((r) => {
    const s = app.listen(0, "127.0.0.1", () => r(s));
  });
  const a = server.address();
  if (!a || typeof a === "string") throw new Error("no address");
  return { server, base: `http://127.0.0.1:${a.port}` };
}
async function call(base: string, path: string, token?: string, init: RequestInit = {}) {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json", ...(init.headers ?? {}) },
  });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* csv */
  }
  return { status: res.status, body: body as Record<string, unknown> & string, headers: res.headers };
}

const actor = buildActorSnapshot({
  userId: "u-1",
  membershipId: "m-1",
  role: "staff",
  title: "Lic.",
  name: "María Loba",
  profession: "Auxiliar",
  cedula: "00112345678",
  ownerType: "doctor",
  ownerId: "doc-1",
  ownerName: "Dr. Manuel Cruz",
});

let repo: MemoryAuditRepository;
beforeEach(() => {
  repo = setAuditRepositoryForTests() as MemoryAuditRepository;
  setNotificationRepositoryForTests();
  resetAllRateLimitsForTests();
});

describe("B1 bitácora", () => {
  it("snapshot: display text, only last 3 cédula digits", () => {
    assert.equal(actor.display, "Lic. María Loba, Auxiliar de Dr. Manuel Cruz");
    assert.equal(actor.cedulaMasked, "***-*****67-8");
    assert.ok(!JSON.stringify(actor).includes("00112345"));
    const f = buildActorSnapshot({ role: "staff", membershipId: "m", title: "Lic.", name: "María Loba", ownerName: "Farmacia Corazón Fuerte" });
    assert.equal(f.display, "Lic. María Loba, Auxiliar de Farmacia Corazón Fuerte");
    assert.equal(buildActorSnapshot({ role: "doctor", name: "Dr. Luis Cabrera" }).display, "Dr. Luis Cabrera");
  });

  it("(c) the stored snapshot does not change when the person is renamed later", async () => {
    const d = getDoctor("doc-1")!;
    const original = d.name;
    await audit.log({ chainKey: "doctor:doc-1", actor: snapshotFor({ kind: "doctor", id: "doc-1", role: "doctor" }), action: "test.one" });
    try {
      d.name = "Dr. Nombre Cambiado";
      await audit.log({ chainKey: "doctor:doc-1", actor: snapshotFor({ kind: "doctor", id: "doc-1", role: "doctor" }), action: "test.two" });
    } finally {
      d.name = original;
    }
    const rows = await repo.chain("doctor:doc-1");
    assert.equal(rows[0].actorDisplay, original);
    assert.equal(rows[0].actor.name, original);
    assert.equal(rows[1].actorDisplay, "Dr. Nombre Cambiado");
  });

  it("chains per entity with seq + prevHash; canonical JSON sorts keys", async () => {
    assert.equal(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: undefined } }), '{"a":{"d":[1,{"y":2,"z":1}]},"b":1}');
    for (let i = 0; i < 3; i++) await audit.log({ chainKey: "doctor:doc-1", actor, action: "x.y", after: { i } });
    await audit.log({ chainKey: "doctor:doc-2", actor, action: "x.y" });
    const c = await repo.chain("doctor:doc-1");
    assert.deepEqual(c.map((r) => r.seq), [1, 2, 3]);
    assert.equal(c[1].prevHash, c[0].hash);
    assert.equal((await repo.chain("doctor:doc-2"))[0].seq, 1);
    const v = await verifyAudit();
    assert.ok(v.length === 2 && v.every((r) => r.ok));
  });

  it("concurrent writes keep a gap-free chain", async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => audit.log({ chainKey: "doctor:doc-1", actor, action: "c.c", after: { i } })));
    const [r] = await verifyAudit("doctor:doc-1");
    assert.equal(r.events, 20);
    assert.ok(r.ok);
  });

  it("(b) audit:verify detects an event altered, a broken link and a deleted event", async () => {
    for (let i = 0; i < 4; i++) await audit.log({ chainKey: "doctor:doc-1", actor, action: "a.b", after: { i } });
    (repo.rows[1].after as { i: number }).i = 99;
    let [r] = await verifyAudit("doctor:doc-1");
    assert.equal(r.ok, false);
    assert.deepEqual(r.problems.map((p) => [p.seq, p.reason]), [[2, "hash_mismatch"]]);
    (repo.rows[1].after as { i: number }).i = 1;
    repo.rows[2].actorDisplay = "Otra persona";
    [r] = await verifyAudit("doctor:doc-1");
    assert.deepEqual(r.problems.map((p) => [p.seq, p.reason]), [[3, "hash_mismatch"]]);
    repo.rows[2].actorDisplay = actor.display;
    repo.rows.splice(1, 1);
    [r] = await verifyAudit("doctor:doc-1");
    assert.ok(r.problems.some((p) => p.reason === "seq_gap") && r.problems.some((p) => p.reason === "prev_mismatch"));
  });

  it("before/after never keep sensitive keys; IP stored only as hash", async () => {
    const row = await audit.log({
      chainKey: "doctor:doc-1",
      actor,
      action: "s.s",
      before: { password: "x", cedula: "00112345678", nombre: "A", note: "diagnóstico" },
      after: { email: "maria@example.com", nested: { token: "t" } },
      ipHash: "abc",
    });
    const s = JSON.stringify(row);
    for (const bad of ["00112345678", "diagnóstico", "maria@example.com", '"t"']) assert.ok(!s.includes(bad), bad);
    const b = row!.before as Record<string, unknown>;
    assert.equal(b.nombre, "[omitido]");
  });

  it("fail-open: a write failure returns null, raises an alert and does not throw", async () => {
    const events = resetEventsForTests();
    const broken: AuditRepository = {
      append: async () => {
        throw new Error("db down");
      },
      search: async () => ({ items: [], total: 0 }),
      chain: async () => [],
      chainKeys: async () => [],
    };
    setAuditRepositoryForTests(broken);
    assert.equal(await audit.log({ chainKey: "doctor:doc-1", actor, action: "z.z" }), null);
    const ev = await events.query({ type: "audit.write_failed" });
    assert.equal(ev.items.length, 1, JSON.stringify(ev).slice(0, 300));
  });
});

describe("Cumplimiento: sin datos personales del paciente en la bitácora", () => {
  it("drops names, cédula, email, phone and free text in any key or value", async () => {
    const row = await audit.log({
      chainKey: "doctor:doc-1",
      actor,
      action: "patient.update",
      object: "Juan Pérez",
      patientId: "pat-abc",
      after: {
        status: "active",
        when: "2026-10-31T12:00:00.000Z",
        id: "pat-abc",
        fullName: "Juan Pérez",
        x1: "Juan Pérez",
        x2: "juan@example.com",
        x3: "8095551234",
        x4: "001-1234567-8",
        x5: "le duele la cabeza",
        telefono: "809",
        list: ["ok_value", "texto libre aquí"],
      },
    });
    const a = row!.after as Record<string, unknown>;
    assert.equal(a.status, "active");
    assert.equal(a.when, "2026-10-31T12:00:00.000Z");
    assert.equal(a.id, "pat-abc");
    for (const k of ["fullName", "x1", "x2", "x3", "x4", "x5", "telefono"]) assert.equal(a[k], "[omitido]", k);
    assert.deepEqual(a.list, ["ok_value", "[omitido]"]);
    assert.equal(row!.object, "[omitido]");
    const s = JSON.stringify(row);
    for (const bad of ["Juan", "juan@", "8095551234", "1234567", "cabeza"]) assert.ok(!s.includes(bad), bad);
  });
});

describe("B1 utilidades", () => {
  it("blind index: deterministic, normalized, domain-separated, keyed", () => {
    assert.equal(blindIndex("cedula", "001-1234567-8"), blindIndex("cedula", "00112345678"));
    assert.notEqual(blindIndex("cedula", "00112345678"), blindIndex("email", "00112345678"));
    const k = { BLIND_INDEX_KEY: "a".repeat(64) } as NodeJS.ProcessEnv;
    assert.notEqual(blindIndex("cedula", "00112345678", k), blindIndex("cedula", "00112345678"));
    assert.throws(() => blindIndex("cedula", "1", { NODE_ENV: "production" } as NodeJS.ProcessEnv));
    assert.match(blindIndex("cedula", "00112345678"), /^[0-9a-f]{64}$/);
  });
  it("field encryption round-trips (and encrypts when a key is set)", () => {
    const prev = process.env.FIELD_ENCRYPTION_KEY;
    process.env.FIELD_ENCRYPTION_KEY = "b".repeat(64);
    try {
      const c = encryptField("00112345678");
      assert.ok(c.startsWith("enc:f1:") && !c.includes("00112345678"));
      assert.equal(decryptField(c), "00112345678");
    } finally {
      if (prev === undefined) delete process.env.FIELD_ENCRYPTION_KEY;
      else process.env.FIELD_ENCRYPTION_KEY = prev;
    }
  });
  it("mask: last 3 digits only", () => {
    assert.equal(maskCedula3("001-1234567-8"), "***-*****67-8");
    assert.equal(maskCedula3(null), null);
  });
  it("staff session policy: 30 min idle, 12 h absolute, configurable", () => {
    const now = new Date("2026-10-31T12:00:00Z");
    const ago = (ms: number) => new Date(now.getTime() - ms);
    assert.equal(sessionExpired({ createdAt: ago(3600e3), lastSeenAt: ago(29 * 60e3) }, now), false);
    assert.equal(sessionExpired({ createdAt: ago(3600e3), lastSeenAt: ago(30 * 60e3) }, now), "idle");
    assert.equal(sessionExpired({ createdAt: ago(12 * 3600e3), lastSeenAt: ago(1000) }, now), "absolute");
    assert.deepEqual(staffSessionPolicy({ AUX_SESSION_IDLE_MINUTES: "15", AUX_SESSION_ABSOLUTE_HOURS: "8" } as NodeJS.ProcessEnv), { idleMs: 15 * 60e3, absoluteMs: 8 * 3600e3 });
    assert.deepEqual(staffSessionPolicy({ AUX_SESSION_IDLE_MINUTES: "-1" } as NodeJS.ProcessEnv).idleMs, 30 * 60e3);
  });
  it("can(): deny by default", async () => {
    assert.equal(await can(null, "audit.view", { chainKey: "doctor:doc-1" }), false);
    const a = { kind: "doctor" as const, id: "doc-1", role: "doctor" as const };
    assert.equal(await can(a, "audit.view", { chainKey: "doctor:doc-2" }), false);
    assert.equal(await can(a, "audit.view", {}), false);
    assert.equal(await can(a, "nope" as never), false);
    assert.equal(await can(a, "audit.view", { chainKey: "doctor:doc-1" }), true);
  });
});

describe("B1 notificaciones (servicio)", () => {
  const saved = { RESEND_API_KEY: process.env.RESEND_API_KEY, MAIL_FROM: process.env.MAIL_FROM };
  let sent: Array<{ from: string; to: string[]; subject: string; text: string }> = [];
  let fail = 0;
  beforeEach(() => {
    sent = [];
    fail = 0;
    process.env.RESEND_API_KEY = "re_test_key";
    process.env.MAIL_FROM = "DoctoresRD <citas@doctoresrd.com>";
    setMailHttpClient({
      fetch: (async (_u: unknown, init?: { body?: unknown }) => {
        if (fail-- > 0) return new Response("{}", { status: 500 });
        sent.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ id: "em_1" }), { status: 200 });
      }) as typeof fetch,
    });
  });
  afterEach(() => {
    resetMailHttpClient();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("(d) email sent from no-responder in Spanish; retried with backoff after a failure", async () => {
    const r = setNotificationRepositoryForTests() as MemoryNotificationRepository;
    fail = 1;
    const t0 = new Date("2026-10-31T12:00:00Z");
    await notify({ recipientType: "doctor", recipientId: "doc-1", type: "system.test", payload: { title: "Hola" }, email: true, now: t0 });
    await processEmailOutbox(t0);
    assert.equal(r.rows[0].emailStatus, "pending");
    assert.equal(r.rows[0].emailAttempts, 1);
    assert.equal(await processEmailOutbox(new Date(t0.getTime() + 30e3)), 0, "not due yet");
    assert.equal(await processEmailOutbox(new Date(t0.getTime() + 61e3)), 1);
    assert.equal(r.rows[0].emailStatus, "sent");
    assert.equal(sent.length, 1);
    assert.match(sent[0].from, /no-responder@doctoresrd\.com/);
    assert.match(sent[0].text, /No respondas/);
  });
  it("gives up after 5 attempts; unknown recipient → skipped", async () => {
    const r = setNotificationRepositoryForTests() as MemoryNotificationRepository;
    fail = 99;
    let t = new Date("2026-10-31T12:00:00Z");
    await notify({ recipientType: "doctor", recipientId: "doc-1", type: "system.test", email: true, now: t });
    for (let i = 0; i < 6; i++) {
      await processEmailOutbox(t);
      t = new Date(t.getTime() + 3 * 3600e3);
    }
    assert.equal(r.rows[0].emailStatus, "failed");
    assert.equal(r.rows[0].emailAttempts, 5);
    await notify({ recipientType: "doctor", recipientId: "nobody", type: "system.test", email: true, now: t });
    await processEmailOutbox(t);
    assert.equal(r.rows[1].emailStatus, "skipped");
  });
});

describe("B1 rutas con AUXILIARES_ENABLED=1", () => {
  let srv: { server: Server; base: string };
  before(async () => {
    process.env.AUXILIARES_ENABLED = "1";
    srv = await listen();
  });
  after(async () => {
    delete process.env.AUXILIARES_ENABLED;
    await new Promise<void>((r) => srv.server.close(() => r()));
  });

  it("(d) notification reaches the bell; mark read is scoped to the recipient (no IDOR)", async () => {
    const n = await notify({ recipientType: "doctor", recipientId: "doc-1", type: "system.test", payload: { title: "Prueba" } });
    let r = await call(srv.base, "/auxiliares/notifications", doc1);
    assert.equal(r.status, 200);
    assert.equal(r.body.unread, 1);
    assert.equal((r.body.items as Array<{ title: string }>)[0].title, "Prueba");
    r = await call(srv.base, "/auxiliares/notifications", doc2);
    assert.equal(r.body.total, 0);
    r = await call(srv.base, "/auxiliares/notifications/read", doc2, { method: "POST", body: JSON.stringify({ ids: [n.id] }) });
    assert.equal(r.body.updated, 0);
    r = await call(srv.base, "/auxiliares/notifications/read", doc1, { method: "POST", body: JSON.stringify({ ids: ["bad id!"] }) });
    assert.equal(r.status, 400);
    r = await call(srv.base, "/auxiliares/notifications/read", doc1, { method: "POST", body: JSON.stringify({ ids: [n.id] }) });
    assert.equal(r.body.updated, 1);
    assert.equal((await call(srv.base, "/auxiliares/notifications", doc1)).body.unread, 0);
  });

  it("supervisor audit view: own chain only, filters, pagination, validation", async () => {
    for (let i = 0; i < 55; i++) await audit.log({ chainKey: "doctor:doc-1", actor, action: i % 2 ? "a.odd" : "a.even", patientId: i === 3 ? "pat-1" : null });
    await audit.log({ chainKey: "doctor:doc-2", actor, action: "secret.other" });
    let r = await call(srv.base, "/auxiliares/audit", doc1);
    assert.equal(r.status, 200);
    assert.equal(r.body.total, 55);
    assert.equal((r.body.items as unknown[]).length, 50);
    assert.equal(((await call(srv.base, "/auxiliares/audit?page=2", doc1)).body.items as unknown[]).length, 5);
    assert.equal((await call(srv.base, "/auxiliares/audit?action=a.odd", doc1)).body.total, 27);
    assert.equal((await call(srv.base, "/auxiliares/audit?patientId=pat-1", doc1)).body.total, 1);
    assert.equal((await call(srv.base, "/auxiliares/audit?actorUserId=u-1", doc1)).body.total, 55);
    assert.equal((await call(srv.base, "/auxiliares/audit?from=2000-01-01&to=2000-01-02", doc1)).body.total, 0);
    assert.equal((await call(srv.base, "/auxiliares/audit?from=31-10-2026", doc1)).status, 400);
    assert.equal((await call(srv.base, "/auxiliares/audit?action=DROP%20TABLE", doc1)).status, 400);
    r = await call(srv.base, "/auxiliares/audit", doc2);
    assert.deepEqual((r.body.items as Array<{ action: string }>).map((x) => x.action), ["secret.other"]);
    assert.equal((await call(srv.base, "/auxiliares/audit", pharm)).body.total, 0);
    assert.equal((await call(srv.base, "/auxiliares/audit", patient)).status, 403);
    assert.equal((await call(srv.base, "/auxiliares/audit")).status, 401);
  });

  it("CSV export: escaped, formula-safe, audited", async () => {
    await audit.log({ chainKey: "doctor:doc-1", actor, action: "a.b", object: "+SUM:A1" });
    const r = await call(srv.base, "/auxiliares/audit.csv", doc1);
    assert.equal(r.status, 200);
    assert.match(String(r.headers.get("content-type")), /text\/csv/);
    assert.ok(String(r.body).includes(`'+SUM:A1`));
    const rows = await repo.chain("doctor:doc-1");
    assert.equal(rows.at(-1)!.action, "audit.exported");
    assert.ok((await verifyAudit("doctor:doc-1"))[0].ok);
  });

  it("(e) rate limiting per account blocks after N exports", async () => {
    for (let i = 0; i < 10; i++) assert.equal((await call(srv.base, "/auxiliares/audit.csv", doc1)).status, 200);
    assert.equal((await call(srv.base, "/auxiliares/audit.csv", doc1)).status, 429);
    assert.equal((await call(srv.base, "/auxiliares/audit.csv", doc2)).status, 200, "other account unaffected");
  });
});

describe("(f) B1 con AUXILIARES_ENABLED apagado (por defecto)", () => {
  let srv: { server: Server; base: string };
  before(async () => {
    delete process.env.AUXILIARES_ENABLED;
    srv = await listen();
  });
  after(async () => {
    await new Promise<void>((r) => srv.server.close(() => r()));
  });
  it("no new route exists; existing routes answer as before", async () => {
    for (const p of ["/auxiliares/audit", "/auxiliares/audit.csv", "/auxiliares/notifications"]) {
      const r = await call(srv.base, p, doc1);
      assert.equal(r.status, 404, p);
    }
    assert.equal((await call(srv.base, "/health")).status, 200);
    assert.equal((await call(srv.base, "/specialties")).status, 200);
    assert.equal(repo.rows.length, 0, "nothing audited");
  });
});
