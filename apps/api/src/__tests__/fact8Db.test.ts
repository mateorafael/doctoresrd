/** Fase 8 E2E por rol contra Postgres: propietario, auxiliar con permisos de solo lectura, auxiliar sin permisos, otra entidad y flag apagado. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";

const DB_URL = process.env.TEST_DATABASE_URL;
const uid = (p: string) => `${p}-${randomBytes(6).toString("hex")}`;
function ced(prefix: string): string {
  let sum = 0;
  for (let i = 0; i < 10; i++) { let n = Number(prefix[i]) * (i % 2 === 0 ? 1 : 2); if (n > 9) n -= 9; sum += n; }
  return prefix + String((10 - (sum % 10)) % 10);
}

describe("Facturación F8 E2E por rol (Postgres)", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
  const db = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  let server: Server; let base = "";
  let audits: { rows: { action: string; after?: unknown; before?: unknown }[] };
  const sent: { to: string[]; subject: string; text: string }[] = [];
  let staffRepo: any;
  let d1 = "", d2 = "", RE1 = "", encId = "", reportId = "";
  const A = { cookie: "", id: "" }, B = { cookie: "", id: "" };
  const call = async (path: string, o: { bearer?: string; cookie?: string; method?: string; body?: unknown; reauth?: string } = {}) => {
    const r = await fetch(`${base}${path}`, { method: o.method ?? (o.body !== undefined ? "POST" : "GET"),
      headers: { "content-type": "application/json", "x-drd-csrf": "1", ...(o.bearer ? { authorization: `Bearer ${o.bearer}` } : {}), ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.reauth ? { "x-drd-reauth": o.reauth } : {}) },
      ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) });
    const m = /drd_staff=([^;]*)/.exec(r.headers.get("set-cookie") ?? "");
    return { status: r.status, body: (await r.json().catch(() => null)) as any, cookie: m?.[1] ? `drd_staff=${m[1]}` : "" };
  };
  const member = async (email: string, cedula: string, into: { cookie: string; id: string }) => {
    const n = sent.length;
    assert.equal((await call("/auxiliares/staff", { bearer: d1, body: { title: "Lic.", firstNames: "Ana", lastNames: "Prueba", cedula, email, profession: "Secretaria" } })).status, 202);
    for (let i = 0; i < 200 && sent.length === n; i++) await new Promise((r) => setTimeout(r, 10));
    const token = /#t=([A-Za-z0-9_-]+)/.exec(sent.at(-1)!.text)![1];
    assert.equal((await call("/auxiliares/portal/activate/complete", { body: { token, cedula, password: "Caballo-Verde-Montaña-42", accept: { privacidad: true, terminos: true, confidencialidad: true }, profileConfirmed: true } })).status, 200);
    const l = await call("/auxiliares/portal/login", { body: { email, password: "Caballo-Verde-Montaña-42" } });
    assert.equal(l.status, 200);
    const u = [...staffRepo.users.values()].find((x: any) => x.email === email);
    into.cookie = l.cookie; into.id = [...staffRepo.memberships.values()].find((m: any) => m.staffUserId === u.id).id;
  };

  before(async () => {
    process.env.BILLING_ENABLED = "1"; process.env.AUXILIARES_ENABLED = "1";
    process.env.FIELD_ENCRYPTION_KEY ??= "b".repeat(64);
    process.env.RESEND_API_KEY = "re_test_key"; process.env.MAIL_FROM = "DoctoresRD <citas@doctoresrd.com>";
    const mail = await import("../services/mail");
    mail.setMailHttpClient({ fetch: (async (_u: unknown, init?: { body?: unknown }) => { sent.push(JSON.parse(String(init?.body))); return new Response(JSON.stringify({ id: "em_1" }), { status: 200 }); }) as typeof fetch });
    (await import("../facturacion/db")).setFactDbForTests(db);
    audits = (await import("../auxiliares/audit")).setAuditRepositoryForTests() as never;
    (await import("../auxiliares/notifications")).setNotificationRepositoryForTests();
    staffRepo = (await import("../auxiliares/staff/store")).setStaffRepositoryForTests();
    (await import("../auxiliares/permissions/store")).setPermissionRepositoryForTests();
    (await import("../services/rateLimit")).resetAllRateLimitsForTests();
    const { signToken } = await import("../middleware/auth");
    d1 = signToken({ sub: "doc-1", role: "doctor", email: "d1@x.com" }); d2 = signToken({ sub: "doc-2", role: "doctor", email: "d2@x.com" });
    RE1 = (await import("../auxiliares/reauth")).issueOwnerReauth({ kind: "doctor", id: "doc-1", role: "doctor" } as never);
    const { createApp } = await import("../app");
    server = await new Promise((r) => { const s = createApp().listen(0, "127.0.0.1", () => r(s)); });
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const ent = (await call("/facturacion/entidad/activar", { bearer: d1, body: {} })).body.entity;
    await call("/facturacion/entidad/activar", { bearer: d2, body: {} });
    encId = (await db.factEncounter.create({ data: { entityId: ent.id, number: 900000 + Math.floor(Math.random() * 99999), patientId: uid("pat"), professionalId: "doc-1", serviceDate: new Date("2026-02-10T12:00:00-04:00"), type: "consulta", sourceKind: "test", sourceEntryId: uid("e") } })).id;
    reportId = (await db.factMonthlyReport.create({ data: { entityId: ent.id, period: uid("p").slice(0, 16), file: new Uint8Array([1]), sha256: "0", createdBy: "test" } })).id;
    await member("fa@x.com", ced("0011234567"), A);
    await member("fb@x.com", ced("4023456789"), B);
    const g = await call("/auxiliares/permissions/bulk", { bearer: d1, reauth: RE1, body: { changes: ["fact_ver_dashboards", "fact_descargar"].map((permission) => ({ membershipId: A.id, permission, op: "grant" })) } });
    assert.equal(g.status, 200, JSON.stringify(g.body));
  });
  after(async () => {
    server?.close();
    (await import("../services/mail")).resetMailHttpClient();
    for (const k of ["BILLING_ENABLED", "AUXILIARES_ENABLED"]) delete process.env[k];
    await db.$disconnect();
  });
  const S = "/auxiliares/portal/facturacion";

  it("matriz de permisos por rol", async () => {
    // propietario: todo, incluida configuración
    for (const p of ["/dashboard", "/reportes/mensuales", "/encuentros", `/encuentros/${encId}`, "/comprobantes", "/cxc", "/tarifarios", "/servicios"]) assert.equal((await call(`/facturacion${p}`, { bearer: d1 })).status, 200, p);
    // auxiliar contable (dashboards + descargar)
    assert.equal((await call(`${S}/dashboard`, { cookie: A.cookie })).status, 200);
    assert.equal((await call(`${S}/reportes/mensuales`, { cookie: A.cookie })).status, 200);
    assert.equal((await call(`${S}/reportes/mensuales/${reportId}/xlsx`, { cookie: A.cookie })).status, 200);
    for (const p of ["/encuentros", `/encuentros/${encId}`, "/comprobantes"]) assert.equal((await call(`${S}${p}`, { cookie: A.cookie })).status, 403, p);
    assert.equal((await call(`${S}/encuentros/${encId}/confirmar`, { cookie: A.cookie, body: {} })).status, 403);
    // solo propietario, aun con permisos
    const own = [["PATCH", "/entidad/ajustes", {}], ["POST", "/servicios", { code: "X", description: "X" }], ["PUT", "/secuencias/32", { desde: "1", hasta: "2" }], ["POST", "/comprobantes/x/anular", {}], ["POST", "/comprobantes/x/nota-credito", {}], ["POST", "/tarifarios/importar", {}]] as const;
    for (const [method, p, body] of own) { const r = await call(`${S}${p}`, { cookie: A.cookie, method, body }); assert.equal(r.status, 403, p); }
    // auxiliar sin permisos
    for (const p of ["/dashboard", "/reportes/mensuales", "/encuentros", "/comprobantes", `/dashboard/excel?mes=2026-02`]) assert.equal((await call(`${S}${p}`, { cookie: B.cookie })).status, 403, p);
    // sin sesión
    assert.equal((await call("/facturacion/dashboard")).status, 401);
    assert.equal((await call(`${S}/dashboard`)).status, 401);
  });

  it("otra entidad: 404 sobre recursos ajenos y datos aislados", async () => {
    assert.equal((await call(`/facturacion/encuentros/${encId}`, { bearer: d2 })).status, 404);
    assert.equal((await call(`/facturacion/encuentros/${encId}/confirmar`, { bearer: d2, body: {} })).status, 404);
    assert.equal((await call(`/facturacion/reportes/mensuales/${reportId}/xlsx`, { bearer: d2 })).status, 404);
    const l = await call("/facturacion/encuentros", { bearer: d2 });
    assert.ok(!JSON.stringify(l.body).includes(encId));
    assert.ok(!JSON.stringify((await call("/facturacion/reportes/mensuales", { bearer: d2 })).body).includes(reportId));
  });

  it("auditoría sin PII y errores en español sin trazas", async () => {
    const r = await call("/facturacion/dashboard?desde=x", { bearer: d1 });
    assert.equal(r.status, 400); assert.ok(!/at .*\.ts|stack/i.test(JSON.stringify(r.body)));
    // payloads (before/after): sólo IDs, enums, fechas y montos. El actor lleva el snapshot B2 (nombre, cédula enmascarada).
    const facts = audits.rows.filter((x) => x.action.startsWith("fact"));
    const blob = JSON.stringify(facts.map((x) => [x.before, x.after]));
    assert.ok(!JSON.stringify(facts).includes(ced("0011234567")));
    assert.ok(blob.length > 2);
    for (const pii of ["fa@x.com", "fb@x.com", "Prueba", "Ana", ced("0011234567")]) assert.ok(!blob.includes(pii), `${pii} ${blob.slice(Math.max(0, blob.indexOf(pii) - 300), blob.indexOf(pii) + 50)}`);
  });

  it("flag apagado: la facturación no existe", async () => {
    delete process.env.BILLING_ENABLED;
    const { createApp } = await import("../app");
    const off: Server = await new Promise((r) => { const s = createApp().listen(0, "127.0.0.1", () => r(s)); });
    const prev = base; base = `http://127.0.0.1:${(off.address() as { port: number }).port}`;
    try {
      assert.equal((await call("/facturacion/dashboard", { bearer: d1 })).status, 404);
      assert.equal((await call(`${S}/dashboard`, { cookie: A.cookie })).status, 404);
    } finally { base = prev; off.close(); process.env.BILLING_ENABLED = "1"; }
  });
});
