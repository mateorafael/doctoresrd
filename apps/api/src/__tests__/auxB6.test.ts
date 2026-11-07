/** Auxiliares B6: acciones críticas "con aprobación del profesional" (pruebas a–h). */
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
import { DEMO_DOCTOR_PASSWORD } from "../data/authStore";
import { issueOwnerReauth } from "../auxiliares/reauth";
import { setPermissionRepositoryForTests, type MemoryPermissionRepository } from "../auxiliares/permissions/store";
import { sweepExpiredGrants, effectiveGrants } from "../auxiliares/permissions/service";
import { listPermissions, TEMPLATES } from "../auxiliares/permissions/registry";

const DPW = DEMO_DOCTOR_PASSWORD;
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
import { setApprovalRepositoryForTests, type MemoryApprovalRepository } from "../auxiliares/approvals/store";
import { sweepExpiredActions, getApprovableAction } from "../auxiliares/approvals/service";

let appr: MemoryApprovalRepository;
beforeEach(() => { appr = setApprovalRepositoryForTests() as MemoryApprovalRepository; });
async function req(path: string, o: { method?: string; body?: unknown; bearer?: string; reauth?: string; cookie?: string } = {}) {
  const res = await fetch(`${base}${path}`, {
    method: o.method ?? (o.body !== undefined ? "POST" : "GET"),
    headers: { "content-type": "application/json", "x-drd-csrf": "1", ...(o.bearer ? { authorization: `Bearer ${o.bearer}` } : {}), ...(o.reauth ? { "x-drd-reauth": o.reauth } : {}), ...(o.cookie ? { cookie: o.cookie } : {}) },
    body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}
const P = "/auxiliares/portal";
/** A = auxiliar with gestionar_auxiliares "con aprobación" (+ preparar_documentos); B = target. */
async function setup() {
  const A = await member("a@x.com", C1);
  const B = await member("b@x.com", C2);
  assert.equal((await bulk([
    { membershipId: A.id, permission: "gestionar_auxiliares", op: "grant", mode: "con_aprobacion" },
    { membershipId: A.id, permission: "preparar_documentos", op: "grant" },
  ], { bearer: doc1, reauth: RE1 })).status, 200);
  assert.equal((await req(`${P}/reauth`, { cookie: A.cookie, body: { password: PW } })).status, 200);
  const r = await req(`${P}/team/permissions/bulk`, { cookie: A.cookie, body: { changes: [{ membershipId: B.id, permission: "preparar_documentos", op: "grant" }] } });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  assert.equal(r.body.pending, true);
  return { A, B, id: r.body.requestId as string };
}
const hasGrant = async (mid: string, p: string) => (await effectiveGrants(mid)).some((g) => g.permission === p);
const pendingItem = async (id: string) => (await req("/auxiliares/approvals", { bearer: doc1 })).body.items.find((x: any) => x.id === id);

describe("B6 con aprobación", () => {
  it("(a) queda pendiente y no se ejecuta hasta que el profesional aprueba con reautenticación", async () => {
    const { A, B, id } = await setup();
    assert.equal(await hasGrant(B.id, "preparar_documentos"), false);
    const it0 = await pendingItem(id);
    assert.ok(it0 && it0.status === "pendiente" && it0.lines[0].includes("Preparar documentos"));
    // Login / earlier reauth token alone are not enough: password required in the request.
    assert.equal((await req(`/auxiliares/approvals/${id}/approve`, { bearer: doc1, reauth: RE1, body: { payloadHash: it0.payloadHash } })).status, 400);
    assert.equal((await req(`/auxiliares/approvals/${id}/approve`, { bearer: doc1, reauth: RE1, body: { password: "mala-clave-9", payloadHash: it0.payloadHash } })).status, 401);
    assert.deepEqual(events("reauth.failed").at(-1)!.after, { purpose: "approve" });
    assert.ok(!JSON.stringify(audits.rows).includes("mala-clave-9"));
    assert.equal(await hasGrant(B.id, "preparar_documentos"), false);
    const ok = await req(`/auxiliares/approvals/${id}/approve`, { bearer: doc1, reauth: RE1, body: { password: DPW, payloadHash: it0.payloadHash } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(await hasGrant(B.id, "preparar_documentos"), true);
    assert.equal((await req(`/auxiliares/approvals/${id}/approve`, { bearer: doc1, reauth: RE1, body: { password: DPW, payloadHash: it0.payloadHash } })).status, 409);
    const mine = await req(`${P}/my-action-requests`, { cookie: A.cookie });
    assert.equal(mine.body.items[0].status, "aprobada");
    const g = events("staff.permission_granted").at(-1)!;
    assert.equal((g.after as any).approvalRequest, id);
    assert.ok(events("action.requested").length === 1 && events("action.approved").length === 1);
    assert.ok((await verifyAudit()).every((v) => v.ok));
  });

  it("execution failure is failed, never executed or announced as success", async () => {
    const { A, id } = await setup();
    const row = appr.rows.get(id)!;
    const def = getApprovableAction(row.actionType)!;
    const execute = def.execute;
    def.execute = async () => { throw new Error("injected failure"); };
    try {
      const r = await req(`/auxiliares/approvals/${id}/approve`, { bearer: doc1, body: { password: DPW, payloadHash: row.payloadHash } });
      assert.equal(r.status, 500);
      assert.equal((await appr.get(id))!.status, "fallida");
      assert.notEqual((await appr.get(id))!.resultCode, "EXECUTED");
      assert.equal(events("action.approved").length, 0);
      const n = await req(`${P}/notifications`, { cookie: A.cookie });
      assert.ok(JSON.stringify(n.body).includes("no se pudo ejecutar"));
      assert.ok(!JSON.stringify(n.body).includes("aprobada y ejecutada"));
    } finally { def.execute = execute; }
  });

  it("concurrent approval cannot replay an in-flight action or report early success", async () => {
    const { A, id } = await setup();
    const row = appr.rows.get(id)!;
    const def = getApprovableAction(row.actionType)!;
    const execute = def.execute;
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    let entered!: () => void;
    const started = new Promise<void>((r) => { entered = r; });
    let calls = 0;
    def.execute = async (...args) => { calls++; entered(); await held; return execute(...args); };
    const body = { password: DPW, payloadHash: row.payloadHash };
    const first = req(`/auxiliares/approvals/${id}/approve`, { bearer: doc1, body });
    try {
      await started;
      assert.equal((await appr.get(id))!.status, "ejecutando");
      assert.equal((await req(`/auxiliares/approvals/${id}/approve`, { bearer: doc1, body })).status, 409);
      assert.equal(events("action.approved").length, 0);
      const n = await req(`${P}/notifications`, { cookie: A.cookie });
      assert.ok(!JSON.stringify(n.body).includes("aprobada y ejecutada"));
      release();
      assert.equal((await first).status, 200);
      assert.equal(calls, 1);
      assert.equal((await appr.get(id))!.resultCode, "EXECUTED");
    } finally { release(); def.execute = execute; }
  });

  it("(b) acción alterada (contenido o estado) se rechaza y no se ejecuta", async () => {
    const { B, id } = await setup();
    const it0 = await pendingItem(id);
    assert.equal((await req(`/auxiliares/approvals/${id}/approve`, { bearer: doc1, reauth: RE1, body: { password: DPW, payloadHash: "0".repeat(64) } })).body.code, "ACTION_ALTERED");
    assert.equal(await hasGrant(B.id, "preparar_documentos"), false);
    assert.equal((await appr.get(id))!.status, "rechazada");
    // Tampered stored payload
    const s2 = await setupAgain();
    const row = appr.rows.get(s2.id)!;
    (row.payload as any).changes[0].permission = "gestionar_auxiliares";
    assert.equal((await req(`/auxiliares/approvals/${s2.id}/approve`, { bearer: doc1, reauth: RE1, body: { password: DPW, payloadHash: row.payloadHash } })).body.code, "ACTION_ALTERED");
    assert.equal(it0.payloadHash.length, 64);
  });

  it("(b2) si cambió el estado afectado desde la solicitud, se rechaza", async () => {
    const { B, id } = await setup();
    const h = (await pendingItem(id)).payloadHash;
    assert.equal((await bulk([{ membershipId: B.id, permission: "ver_datos_demograficos_paciente", op: "grant" }], { bearer: doc1, reauth: RE1 })).status, 200);
    const r = await req(`/auxiliares/approvals/${id}/approve`, { bearer: doc1, reauth: RE1, body: { password: DPW, payloadHash: h } });
    assert.equal(r.body.code, "STATE_CHANGED");
    assert.equal(await hasGrant(B.id, "preparar_documentos"), false);
  });

  it("(c) vencida a las 72 h nunca se ejecuta", async () => {
    const { A, B, id } = await setup();
    const h = (await pendingItem(id)).payloadHash;
    appr.rows.get(id)!.expiresAt = new Date(Date.now() - 1000);
    assert.equal((await req(`/auxiliares/approvals/${id}/approve`, { bearer: doc1, reauth: RE1, body: { password: DPW, payloadHash: h } })).body.code, "EXPIRED");
    assert.equal(await hasGrant(B.id, "preparar_documentos"), false);
    assert.equal((await appr.get(id))!.status, "expirada");
    // sweep path
    const s2 = await setupAgain();
    assert.equal(await sweepExpiredActions(new Date(Date.now() + 73 * 3_600_000)), 1);
    assert.equal((await appr.get(s2.id))!.status, "expirada");
    assert.ok(events("action.expired").length === 2);
    assert.ok((await req(`${P}/notifications`, { cookie: A.cookie })).status === 200);
  });

  it("(i) contraseña incorrecta repetida: se bloquea (429) y no se aprueba", async () => {
    const { id } = await setup();
    const h = appr.rows.get(id)!.payloadHash;
    for (let i = 0; i < 5; i++) assert.equal((await req(`/auxiliares/approvals/${id}/approve`, { bearer: doc1, body: { password: `x-${i}`, payloadHash: h } })).status, 401);
    assert.equal((await req(`/auxiliares/approvals/${id}/approve`, { bearer: doc1, body: { password: DPW, payloadHash: h } })).status, 429);
    assert.equal(appr.rows.get(id)!.status, "pendiente");
  });

  it("(d) el auxiliar no puede aprobar su propia solicitud", async () => {
    const { A, B, id } = await setup();
    const h = appr.rows.get(id)!.payloadHash;
    assert.equal((await req(`${P}/approvals/${id}/approve`, { cookie: A.cookie, body: { password: PW, payloadHash: h } })).status, 403);
    assert.equal((await req(`${P}/approvals`, { cookie: A.cookie })).status, 403);
    const uid = staff.memberships.get(A.id)!.staffUserId;
    assert.equal(await can({ kind: "staff", id: uid, membershipId: A.id }, "action.approve", { chainKey: "doctor:doc-1", requesterStaffUserId: uid }), false);
    assert.equal(await hasGrant(B.id, "preparar_documentos"), false);
  });

  it("(e) modo: solo permisos críticos; techo; plantilla y solicitudes de acceso exigen la matriz", async () => {
    const { A, B } = await setup();
    assert.equal((await bulk([{ membershipId: B.id, permission: "preparar_documentos", op: "grant", mode: "con_aprobacion" }], { bearer: doc1, reauth: RE1 })).status, 400);
    assert.equal((await bulk([{ membershipId: B.id, permission: "preparar_documentos", op: "grant", mode: "raro" }], { bearer: doc1, reauth: RE1 })).status, 400);
    assert.equal((await req(`${P}/team/staff/${B.id}/template`, { cookie: A.cookie, body: { template: Object.keys(TEMPLATES)[0] } })).body.code, "APPROVAL_REQUIRED");
    // con_aprobacion does not count as a direct grant
    const uid = staff.memberships.get(A.id)!.staffUserId;
    assert.equal(await can({ kind: "staff", id: uid, membershipId: A.id }, "gestionar_auxiliares", { chainKey: "doctor:doc-1" }), false);
    assert.equal(await can({ kind: "staff", id: uid, membershipId: A.id }, "gestionar_auxiliares", { chainKey: "doctor:doc-1", viaApproval: true }), true);
    // requester outside the ceiling → refused at request time (nothing queued)
    const r = await req(`${P}/team/permissions/bulk`, { cookie: A.cookie, body: { changes: [{ membershipId: B.id, permission: "ver_datos_demograficos_paciente", op: "grant" }] } });
    assert.equal(r.status, 403);
    assert.equal(appr.rows.size, 1);
  });

  it("(f) aislamiento: otro profesional no ve ni aprueba", async () => {
    const { id } = await setup();
    assert.equal((await req("/auxiliares/approvals", { bearer: doc2 })).body.items.length, 0);
    assert.equal((await req(`/auxiliares/approvals/${id}/approve`, { bearer: doc2, reauth: issueOwnerReauth({ kind: "doctor", id: "doc-2", role: "doctor" } as never), body: { password: DPW, payloadHash: appr.rows.get(id)!.payloadHash } })).status, 404);
    assert.equal((await req(`/auxiliares/approvals/${id}/reject`, { bearer: pharm, body: {} })).status, 403);
  });

  it("(g) rechazo sin reauth; notificaciones al profesional y al auxiliar", async () => {
    const { A, B, id } = await setup();
    assert.equal((await req(`/auxiliares/approvals/${id}/reject`, { bearer: doc1, body: {} })).status, 200);
    assert.equal(await hasGrant(B.id, "preparar_documentos"), false);
    const n = await req(`${P}/notifications`, { cookie: A.cookie });
    assert.ok(JSON.stringify(n.body).includes("rechazada"));
    const o = await req("/auxiliares/notifications", { bearer: doc1 });
    assert.ok(JSON.stringify(o.body).includes("solicita tu aprobación"));
  });

  it("(h) auditoría sin datos personales; sin \"PENDIENTE\" visible", async () => {
    await setup();
    const ev = audits.rows.filter((r) => r.action.startsWith("action."));
    const txt = JSON.stringify(ev.map((e) => e.after));
    for (const bad of ["María", "Loba", "a@x.com", "b@x.com", C1, C2]) assert.ok(!txt.includes(bad), bad);
    assert.ok(!txt.includes("PENDIENTE"));
  });
});

let n = 0;
/** Second independent request in the same test (new pair of members). */
async function setupAgain() {
  n++;
  const A = await member(`a${n}@x.com`, ced(`00${n}9876543`.slice(0, 10)));
  const B = await member(`b${n}@x.com`, ced(`40${n}1234567`.slice(0, 10)));
  await bulk([{ membershipId: A.id, permission: "gestionar_auxiliares", op: "grant", mode: "con_aprobacion" }, { membershipId: A.id, permission: "preparar_documentos", op: "grant" }], { bearer: doc1, reauth: RE1 });
  await req(`${P}/reauth`, { cookie: A.cookie, body: { password: PW } });
  const r = await req(`${P}/team/permissions/bulk`, { cookie: A.cookie, body: { changes: [{ membershipId: B.id, permission: "preparar_documentos", op: "grant" }] } });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  return { A, B, id: r.body.requestId as string };
}
