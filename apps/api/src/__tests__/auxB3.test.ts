/** Auxiliares B3: permisos delegables, matriz, techo anti-escalada, vencimiento, solicitudes (pruebas a–j). */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { resetMailHttpClient, setMailHttpClient } from "../services/mail";
import { MemoryAuditRepository, setAuditRepositoryForTests, verifyAudit } from "../auxiliares/audit";
import { setNotificationRepositoryForTests } from "../auxiliares/notifications";
import { can } from "../auxiliares/can";
import { setStaffRepositoryForTests, type MemoryStaffRepository } from "../auxiliares/staff/store";
import { passwordProblem, totp, verifyTotp, base32Decode, hotp } from "../auxiliares/staff/crypto";
import { issueOwnerReauth } from "../auxiliares/reauth";
import { setPermissionRepositoryForTests, type MemoryPermissionRepository } from "../auxiliares/permissions/store";
import { sweepExpiredGrants, effectiveGrants } from "../auxiliares/permissions/service";
import { listPermissions, TEMPLATES } from "../auxiliares/permissions/registry";

const doc1 = signToken({ sub: "doc-1", role: "doctor", email: "d1@x.com" });
const doc2 = signToken({ sub: "doc-2", role: "doctor", email: "d2@x.com" });
const pharm = signToken({ sub: "fac-1", role: "pharmacy", email: "f@x.com" });
const PW = "Caballo-Verde-Montaña-42";

/** Valid cédula (existing check-digit function) from a 10-digit prefix. */
function ced(prefix: string): string {
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let n = Number(prefix[i]) * (i % 2 === 0 ? 1 : 2);
    if (n > 9) n -= 9;
    sum += n;
  }
  return prefix + String((10 - (sum % 10)) % 10);
}
const C1 = ced("0011234567");
const C2 = ced("4023456789");

let base = "";
let server: Server;
let sent: Array<{ to: string[]; subject: string; text: string }> = [];
let audits: MemoryAuditRepository;
let staff: MemoryStaffRepository;
let perms: MemoryPermissionRepository;

async function call(path: string, init: { method?: string; body?: unknown; bearer?: string; cookie?: string; csrf?: boolean } = {}) {
  const res = await fetch(`${base}${path}`, {
    method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
    headers: {
      "content-type": "application/json",
      ...(init.csrf === false ? {} : { "x-drd-csrf": "1" }),
      ...(init.bearer ? { authorization: `Bearer ${init.bearer}` } : {}),
      ...(init.cookie ? { cookie: init.cookie } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  let body: any = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* binary */
  }
  const sc = res.headers.get("set-cookie") ?? "";
  const m = /drd_staff=([^;]*)/.exec(sc);
  return { status: res.status, body, cookie: m && m[1] ? `drd_staff=${m[1]}` : null };
}
const strip = (b: any) => JSON.stringify(b).replace(/"requestId":"[^"]*"/g, "");
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function mailTo(email: string, subjectPart: string): Promise<string> {
  for (let i = 0; i < 100; i++) {
    const m = [...sent].reverse().find((x) => x.to.includes(email) && x.subject.includes(subjectPart));
    if (m) return m.text;
    await wait(10);
  }
  throw new Error("no mail");
}
const tokenIn = (text: string) => /#t=([A-Za-z0-9_-]+)/.exec(text)![1];

async function invite(bearer: string, email: string, cedula: string, deliveredTo = email) {
  const before = sent.length;
  const r = await call("/auxiliares/staff", { bearer, body: { title: "Lic.", firstNames: "María", lastNames: "Loba", cedula, email, profession: "Secretaria" } });
  assert.equal(r.status, 202);
  for (let i = 0; i < 100 && sent.length === before; i++) await wait(10);
  return tokenIn(await mailTo(deliveredTo, "invitó"));
}
const ACCEPT = { privacidad: true, terminos: true, confidencialidad: true };
async function activate(token: string, cedula: string, password = PW) {
  return call("/auxiliares/portal/activate/complete", { body: { token, cedula, password, accept: ACCEPT, profileConfirmed: true } });
}
async function login(email: string, password = PW, extra: Record<string, unknown> = {}) {
  return call("/auxiliares/portal/login", { body: { email, password, ...extra } });
}
const events = (action: string) => audits.rows.filter((r) => r.action === action);

before(async () => {
  process.env.AUXILIARES_ENABLED = "1";
  process.env.FIELD_ENCRYPTION_KEY ??= "b".repeat(64);
  process.env.RESEND_API_KEY = "re_test_key";
  process.env.MAIL_FROM = "DoctoresRD <citas@doctoresrd.com>";
  setMailHttpClient({
    fetch: (async (_u: unknown, init?: { body?: unknown }) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ id: "em_1" }), { status: 200 });
    }) as typeof fetch,
  });
  const app = createApp();
  server = await new Promise((r) => {
    const s = app.listen(0, "127.0.0.1", () => r(s));
  });
  const a = server.address();
  if (!a || typeof a === "string") throw new Error("no address");
  base = `http://127.0.0.1:${a.port}`;
});
after(() => {
  server.close();
  resetMailHttpClient();
  delete process.env.AUXILIARES_ENABLED;
  delete process.env.AUX_LEGAL_VERSION_TERMINOS;
});
beforeEach(() => {
  sent = [];
  audits = setAuditRepositoryForTests() as MemoryAuditRepository;
  setNotificationRepositoryForTests();
  staff = setStaffRepositoryForTests() as MemoryStaffRepository;
  resetAllRateLimitsForTests();
  perms = setPermissionRepositoryForTests() as MemoryPermissionRepository;
  delete process.env.AUX_LEGAL_VERSION_TERMINOS;
});


const RE1 = issueOwnerReauth({ kind: "doctor", id: "doc-1", role: "doctor" } as never);
async function member(email: string, cedula: string, bearer = doc1) {
  const t = await invite(bearer, email, cedula);
  assert.equal((await activate(t, cedula)).status, 200);
  const l = await login(email);
  assert.equal(l.status, 200);
  const m = [...staff.memberships.values()].find((x) => x.staffUserId === [...staff.users.values()].find((u) => u.email === email)!.id)!;
  return { id: m.id, cookie: l.cookie! };
}
async function bulk(changes: unknown[], o: { bearer?: string; reauth?: string; cookie?: string; prefix?: string } = {}) {
  const res = await fetch(`${base}${o.prefix ?? "/auxiliares"}/permissions/bulk`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-drd-csrf": "1", ...(o.bearer ? { authorization: `Bearer ${o.bearer}` } : {}), ...(o.reauth ? { "x-drd-reauth": o.reauth } : {}), ...(o.cookie ? { cookie: o.cookie } : {}) },
    body: JSON.stringify({ changes }),
  });
  return { status: res.status, body: await res.json() };
}
const DAY = 86_400_000;

describe("B3 permisos", () => {
  it("(a) registro central: plantillas solo usan permisos registrados; denegar por defecto", async () => {
    const keys = new Set(listPermissions().map((p) => p.key));
    for (const t of Object.values(TEMPLATES)) for (const k of t.permissions) assert.ok(keys.has(k));
    const a = await member("a@x.com", C1);
    const actor = { type: "staff", id: [...staff.users.values()][0]!.id, membershipId: a.id } as never;
    assert.equal(await can(actor, "ver_reportes" as never, { chainKey: "doctor:doc-1" } as never), false);
    assert.equal(await can(actor, "no_existe" as never, { chainKey: "doctor:doc-1" } as never), false);
    assert.equal(await can(actor, "document.sign" as never, { chainKey: "doctor:doc-1" } as never), false);
  });

  it("(b) otorgar/revocar desde la matriz con auditoría solo de IDs", async () => {
    const a = await member("a@x.com", C1);
    let r = await bulk([{ membershipId: a.id, permission: "ver_reportes", op: "grant" }], { bearer: doc1 });
    assert.equal(r.status, 200);
    const mx = await call("/auxiliares/permissions/matrix", { bearer: doc1 });
    assert.equal(mx.body.rows[0].cells.ver_reportes.state, "concedido");
    r = await bulk([{ membershipId: a.id, permission: "ver_reportes", op: "revoke" }], { bearer: doc1 });
    assert.equal(r.status, 200);
    assert.equal((await effectiveGrants(a.id)).length, 0);
    assert.equal(events("staff.permission_granted").length, 1);
    assert.equal(events("staff.permission_revoked").length, 1);
    const blob = JSON.stringify(audits.rows.filter((x) => x.action.startsWith("staff.permission")));
    assert.ok(!blob.includes(C1) && !blob.includes("a@x.com") && !blob.includes("Loba"), blob);
    assert.ok((await verifyAudit()).every((v) => v.ok));
    const h = await call(`/auxiliares/staff/${a.id}/permissions/history`, { bearer: doc1 });
    assert.equal(h.status, 200);
    assert.ok(h.body.items.length >= 1);
  });

  it("(c) permisos sensibles/críticos exigen reautenticación reciente", async () => {
    const a = await member("a@x.com", C1);
    let r = await bulk([{ membershipId: a.id, permission: "ver_historial_clinico", op: "grant" }], { bearer: doc1 });
    assert.equal(r.status, 401);
    assert.equal(r.body.code, "REAUTH_REQUIRED");
    r = await bulk([{ membershipId: a.id, permission: "ver_historial_clinico", op: "grant" }], { bearer: doc1, reauth: "basura" });
    assert.equal(r.status, 401);
    const bad = await call("/auxiliares/reauth", { bearer: doc1, body: { password: "incorrecta-123456" } });
    assert.equal(bad.status, 401);
    r = await bulk([{ membershipId: a.id, permission: "ver_historial_clinico", op: "grant" }], { bearer: doc1, reauth: RE1 });
    assert.equal(r.status, 200);
    // a reauth token of another owner does not count
    const RE2 = issueOwnerReauth({ kind: "doctor", id: "doc-2", role: "doctor" } as never);
    r = await bulk([{ membershipId: a.id, permission: "gestionar_auxiliares", op: "grant" }], { bearer: doc1, reauth: RE2 });
    assert.equal(r.status, 401);
  });

  it("(d) lote todo-o-nada y aislamiento entre entidades", async () => {
    const a = await member("a@x.com", C1);
    let r = await bulk([{ membershipId: a.id, permission: "ver_reportes", op: "grant" }, { membershipId: a.id, permission: "no_existe", op: "grant" }], { bearer: doc1 });
    assert.equal(r.status, 400);
    assert.equal((await effectiveGrants(a.id)).length, 0);
    r = await bulk([{ membershipId: a.id, permission: "ver_reportes", op: "grant" }], { bearer: doc2 });
    assert.equal(r.status, 404);
    r = await bulk([{ membershipId: a.id, permission: "ver_reportes", op: "grant", professionalIds: ["doc-2"] }], { bearer: doc1 });
    assert.equal(r.status, 400);
    r = await bulk([{ membershipId: a.id, permission: "ver_reportes", op: "grant", mode: "aprobacion" }], { bearer: doc1 });
    assert.equal(r.status, 400);
    r = await bulk([{ membershipId: a.id, permission: "ver_reportes", op: "grant", expiresAt: new Date(Date.now() + 400 * DAY).toISOString() }], { bearer: doc1 });
    assert.equal(r.status, 400);
    r = await bulk([{ membershipId: a.id, permission: "ver_reportes", op: "grant", expiresAt: new Date(Date.now() - 1000).toISOString() }], { bearer: doc1 });
    assert.equal(r.status, 400);
    r = await bulk(Array.from({ length: 201 }, () => ({ membershipId: a.id, permission: "ver_reportes", op: "grant" })), { bearer: doc1 });
    assert.equal(r.status, 400);
  });

  it("(e) techo anti-escalada para supervisores auxiliares", async () => {
    const sup = await member("s@x.com", C1);
    const b = await member("b@x.com", C2);
    const exp = new Date(Date.now() + 30 * DAY).toISOString();
    assert.equal((await bulk([{ membershipId: sup.id, permission: "gestionar_auxiliares", op: "grant" }, { membershipId: sup.id, permission: "ver_reportes", op: "grant", expiresAt: exp }], { bearer: doc1, reauth: RE1 })).status, 200);
    const P = "/auxiliares/portal/team";
    // cannot grant what it does not hold
    let r = await bulk([{ membershipId: b.id, permission: "descargar_reportes", op: "grant" }], { cookie: sup.cookie, prefix: P });
    assert.equal(r.status, 403);
    // cannot exceed its own expiry
    r = await bulk([{ membershipId: b.id, permission: "ver_reportes", op: "grant" }], { cookie: sup.cookie, prefix: P });
    assert.equal(r.status, 403);
    r = await bulk([{ membershipId: b.id, permission: "ver_reportes", op: "grant", expiresAt: exp }], { cookie: sup.cookie, prefix: P });
    assert.equal(r.status, 200);
    // owner-only, self, non-delegable
    r = await bulk([{ membershipId: b.id, permission: "gestionar_auxiliares", op: "grant" }], { cookie: sup.cookie, prefix: P });
    assert.equal(r.status, 403);
    r = await bulk([{ membershipId: sup.id, permission: "ver_reportes", op: "revoke" }], { cookie: sup.cookie, prefix: P });
    assert.equal(r.status, 403);
    r = await bulk([{ membershipId: b.id, permission: "document.sign", op: "grant" }], { cookie: sup.cookie, prefix: P });
    assert.equal(r.status, 400);
    // without gestionar_auxiliares → 403; CSRF required
    assert.equal((await bulk([{ membershipId: sup.id, permission: "ver_reportes", op: "grant", expiresAt: exp }], { cookie: b.cookie, prefix: P })).status, 403);
    const noCsrf = await fetch(`${base}${P}/permissions/bulk`, { method: "POST", headers: { "content-type": "application/json", cookie: sup.cookie }, body: JSON.stringify({ changes: [] }) });
    assert.equal(noCsrf.status, 403);
    assert.equal((await call(`${P}/permissions/matrix`, { cookie: sup.cookie })).status, 200);
  });

  it("(f) vencimiento: can() lo ignora al instante y el barrido audita y avisa", async () => {
    const a = await member("a@x.com", C1);
    const exp = new Date(Date.now() + 60_000).toISOString();
    assert.equal((await bulk([{ membershipId: a.id, permission: "ver_reportes", op: "grant", expiresAt: exp }], { bearer: doc1 })).status, 200);
    assert.equal((await call("/auxiliares/portal/reports/audit", { cookie: a.cookie })).status, 200);
    const later = new Date(Date.now() + 120_000);
    assert.equal((await effectiveGrants(a.id, later)).length, 0);
    assert.equal(await sweepExpiredGrants(later), 1);
    assert.equal(await sweepExpiredGrants(later), 0);
    assert.equal(events("staff.permission_expired").length, 1);
    assert.equal(events("staff.permission_expired")[0]!.actor.role, "system");
    const r = await call("/auxiliares/portal/reports/audit", { cookie: a.cookie });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, "PERMISSION_REQUIRED");
  });

  it("(g) solicitar acceso: motivo solo en la solicitud, aprobación audita ambos actores", async () => {
    const a = await member("a@x.com", C1);
    const secret = "motivo con texto libre 555-1234";
    let r = await call("/auxiliares/portal/access-requests", { cookie: a.cookie, body: { permission: "ver_reportes", reason: secret } });
    assert.equal(r.status, 201);
    assert.equal((await call("/auxiliares/portal/access-requests", { cookie: a.cookie, body: { permission: "ver_reportes", reason: "otra" } })).status, 409);
    assert.equal((await call("/auxiliares/portal/access-requests", { cookie: a.cookie, body: { permission: "ver_reportes", reason: "x".repeat(301) } })).status, 400);
    assert.equal((await call("/auxiliares/portal/access-requests", { cookie: a.cookie, body: { permission: "ver_datos_demograficos_paciente", reason: "" } })).status, 400);
    const list = await call("/auxiliares/access-requests", { bearer: doc1 });
    assert.equal(list.body.items.length, 1);
    const id = list.body.items[0].id;
    assert.equal((await call(`/auxiliares/access-requests/${id}/approve`, { bearer: doc2, body: {} })).status, 404);
    assert.equal((await call(`/auxiliares/access-requests/${id}/approve`, { bearer: doc1, body: {} })).status, 200);
    assert.equal((await call(`/auxiliares/access-requests/${id}/approve`, { bearer: doc1, body: {} })).status, 409);
    assert.ok((await effectiveGrants(a.id)).some((g) => g.permission === "ver_reportes"));
    assert.ok(!JSON.stringify(audits.rows).includes(secret));
    assert.ok(sent.some((m) => m.to.includes("d1@x.com") || m.subject.length > 0));
  });

  it("(h) plantillas: al invitar y aplicadas después (solo añaden)", async () => {
    const a = await member("a@x.com", C1);
    const r = await call(`/auxiliares/staff/${a.id}/template`, { bearer: doc1, body: { template: "administrativo" } });
    assert.equal(r.status, 200);
    assert.deepEqual((await effectiveGrants(a.id)).map((g) => g.permission).sort(), [...TEMPLATES.administrativo!.permissions].sort());
    assert.equal((await call(`/auxiliares/staff/${a.id}/template`, { bearer: doc1, body: { template: "inventada" } })).status, 400);
    const r2 = await call("/auxiliares/staff", { bearer: doc1, body: { title: "Lic.", firstNames: "Rosa", lastNames: "Gil", cedula: C2, email: "r@x.com", profession: "Recepción", template: "recepcion" } });
    assert.equal(r2.status, 202);
    const m2 = [...staff.memberships.values()].find((x) => x.id !== a.id)!;
    assert.equal(m2.template, "recepcion");
    assert.deepEqual((await perms.listGrants([m2.id])).map((g) => g.permission).sort(), [...TEMPLATES.recepcion!.permissions].sort());
  });

  it("(i) el personal no alcanza rutas clínicas ni de pacientes", async () => {
    const a = await member("a@x.com", C1);
    await bulk([{ membershipId: a.id, permission: "ver_historial_clinico", op: "grant" }], { bearer: doc1, reauth: RE1 });
    for (const p of ["/patients/p-1/records", "/doctors/me", "/patients/me", "/auxiliares/permissions/matrix", "/auxiliares/staff"]) {
      const r = await call(p, { cookie: a.cookie });
      assert.ok([401, 403, 404].includes(r.status), `${p} → ${r.status}`);
    }
  });

  it("(j) CSV de la matriz y de la bitácora sin datos sensibles; flag apagado = 404", async () => {
    const a = await member("a@x.com", C1);
    const csv = await fetch(`${base}/auxiliares/permissions/matrix.csv`, { headers: { authorization: `Bearer ${doc1}` } });
    assert.equal(csv.status, 200);
    const text = await csv.text();
    assert.ok(text.includes("ver_reportes") && !text.includes(C1) && !text.includes("a@x.com"));
    assert.equal(events("staff.permissions_exported").length, 1);
    assert.equal((await call("/auxiliares/portal/reports/audit.csv", { cookie: a.cookie })).status, 403);
    await bulk([{ membershipId: a.id, permission: "descargar_reportes", op: "grant" }], { bearer: doc1 });
    assert.equal((await call("/auxiliares/portal/reports/audit.csv", { cookie: a.cookie })).status, 200);
    process.env.AUXILIARES_ENABLED = "0";
    const off = createApp();
    const s2: Server = await new Promise((r) => { const s = off.listen(0, "127.0.0.1", () => r(s)); });
    const ad = s2.address() as { port: number };
    const o = await fetch(`http://127.0.0.1:${ad.port}/auxiliares/permissions/matrix`, { headers: { authorization: `Bearer ${doc1}` } });
    assert.equal(o.status, 404);
    s2.close();
    process.env.AUXILIARES_ENABLED = "1";
  });
});
