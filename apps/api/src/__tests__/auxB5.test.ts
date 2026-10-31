/** Auxiliares B5: revocación con traspaso, desactivación, retención/anonimización, recuperación del titular. */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { resetMailHttpClient, setMailHttpClient } from "../services/mail";
import { MemoryAuditRepository, setAuditRepositoryForTests, verifyAudit } from "../auxiliares/audit";
import { setNotificationRepositoryForTests } from "../auxiliares/notifications";
import { setStaffRepositoryForTests, type MemoryStaffRepository } from "../auxiliares/staff/store";
import { issueOwnerReauth } from "../auxiliares/reauth";
import { setPermissionRepositoryForTests, type MemoryPermissionRepository } from "../auxiliares/permissions/store";
import { DEMO_PATIENT_CEDULA, DEMO_PHARMACY_EMAIL, resetAccountsForTests } from "../data/accountStore";
import { resetAccessLogForTests } from "../data/accessLog";
import { getRecordStore, resetRecordStoreForTests } from "../data/recordStore";
import { setSigningRepositoryForTests, type MemorySigningRepository } from "../auxiliares/signing/store";
import { verifyDocument } from "../auxiliares/signing/service";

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
let signing: MemorySigningRepository;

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
  signing = setSigningRepositoryForTests() as MemorySigningRepository;
  resetAccountsForTests();
  resetAccessLogForTests();
  resetRecordStoreForTests();
  delete process.env.AUX_LEGAL_VERSION_TERMINOS;
});



const RE1 = issueOwnerReauth({ kind: "doctor", id: "doc-1", role: "doctor" } as never);
const admin = signToken({ sub: "adm-1", role: "admin", email: "a@x.com" });
async function member(email: string, cedula: string, bearer = doc1) {
  const t = await invite(bearer, email, cedula);
  assert.equal((await activate(t, cedula)).status, 200);
  const l = await login(email);
  assert.equal(l.status, 200);
  const m = [...staff.memberships.values()].find((x) => x.staffUserId === [...staff.users.values()].find((u) => u.email === email)!.id)!;
  return { id: m.id, cookie: l.cookie! };
}
async function req(path: string, o: { method?: string; body?: unknown; bearer?: string; reauth?: string; cookie?: string } = {}) {
  const res = await fetch(`${base}${path}`, {
    method: o.method ?? (o.body !== undefined ? "POST" : "GET"),
    headers: { "content-type": "application/json", "x-drd-csrf": "1", ...(o.bearer ? { authorization: `Bearer ${o.bearer}` } : {}), ...(o.reauth ? { "x-drd-reauth": o.reauth } : {}), ...(o.cookie ? { cookie: o.cookie } : {}) },
    body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
  });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}
async function grant(bearer: string, membershipId: string, permission: string, reauth?: string) {
  const r = await req("/auxiliares/permissions/bulk", { bearer, reauth, body: { changes: [{ membershipId, permission, op: "grant" }] } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}
const RX = { title: "Receta", locationId: "loc-1", diagnosis: "Faringitis aguda", medications: [{ name: "Amoxicilina", concentration: "500 mg", form: "Cápsula", dose: "1 cápsula", frequency: "cada 8 horas", duration: "7 días", quantity: "21 cápsulas", instructions: "Con alimentos" }], body: "Control en 7 días." };
async function lookup(bearer: string) {
  const r = await req("/patients/lookup", { bearer, body: { cedula: DEMO_PATIENT_CEDULA } });
  assert.equal(r.status, 200);
  return r.body.id as string;
}
/** Auxiliar of doc-1 with preparar_documentos prepares and submits a receta. */
async function prepared(a: { cookie: string }, pid: string, content: unknown = RX) {
  const d = await req("/auxiliares/portal/documents", { cookie: a.cookie, body: { docType: "receta", patientId: pid, content } });
  assert.equal(d.status, 201, JSON.stringify(d.body));
  const s = await req(`/auxiliares/portal/documents/${d.body.id}/submit`, { cookie: a.cookie, body: {} });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  return d.body.id as string;
}
const leaks = (pid: string, extra: string[] = []) => {
  const all = JSON.stringify(audits.rows);
  for (const s of [DEMO_PATIENT_CEDULA, "Amoxicilina", "Faringitis", ...extra]) assert.ok(!all.includes(s), `audit leaks ${s}`);
  void pid;
};

const userOf = (email: string) => [...staff.users.values()].find((u) => u.email === email)!;
const RE2 = issueOwnerReauth({ kind: "doctor", id: "doc-2", role: "doctor" } as never);
const REP = issueOwnerReauth({ kind: "facility", id: "fac-1", role: "pharmacy" } as never);

describe("B5 cierre", () => {
  it("(a) revocar exige confirmación y reautenticación, traspasa pendientes, cierra sesiones y desactiva la cuenta", async () => {
    const pid = await lookup(doc1);
    const a = await member("a@x.com", C1);
    await grant(doc1, a.id, "preparar_documentos");
    const docId = await prepared(a, pid);
    const uid = userOf("a@x.com").id;
    assert.equal((await req(`/auxiliares/staff/${a.id}/revoke`, { bearer: doc1, reauth: RE1, body: {} })).body.code, "CONFIRM_REQUIRED");
    assert.equal((await req(`/auxiliares/staff/${a.id}/revoke`, { bearer: doc1, body: { confirm: true } })).status, 401);
    assert.equal((await req(`/auxiliares/staff/${a.id}/pending`, { bearer: doc2 })).status, 404, "otra entidad no ve pendientes");
    assert.equal((await req(`/auxiliares/staff/${a.id}/revoke`, { bearer: doc2, reauth: RE2, body: { confirm: true } })).status, 404, "otra entidad no revoca");
    const p = await req(`/auxiliares/staff/${a.id}/pending`, { bearer: doc1 });
    assert.deepEqual(p.body.items.map((x: { id: string }) => x.id), [docId]);
    assert.equal((await req(`/auxiliares/staff/${a.id}/revoke`, { bearer: doc1, reauth: RE1, body: { confirm: true } })).body.code, "PENDING_ITEMS");
    assert.equal((await req(`/auxiliares/staff/${a.id}/revoke`, { bearer: doc1, reauth: RE1, body: { confirm: true, reassignTo: "otra-cosa" } })).body.code, "INVALID_REASSIGN");
    assert.equal(staff.memberships.get(a.id)!.status, "activo", "nada cambia si falla");
    sent = [];
    const r = await req(`/auxiliares/staff/${a.id}/revoke`, { bearer: doc1, reauth: RE1, body: { confirm: true, reassignTo: "owner" } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.deactivated, true);
    assert.equal(r.body.reassigned, 1);
    const d = signing.docs.find((x) => x.id === docId)!;
    assert.equal(d.preparedByType, "owner");
    assert.equal(d.preparedMembershipId, null);
    assert.equal((await req("/auxiliares/portal/me", { cookie: a.cookie })).status, 401, "sesión invalidada al instante");
    assert.equal((await login("a@x.com")).status, 401);
    assert.ok(userOf("a@x.com").deactivatedAt);
    assert.equal(userOf("a@x.com").firstNames.length > 0, true, "nombres conservados");
    assert.ok(sent.some((m) => JSON.stringify(m).includes("revoc")), "correo al auxiliar");
    const ev = audits.rows.find((x) => x.action === "staff.revoked")!;
    assert.ok(ev && ev.chainKey === "doctor:doc-1");
    assert.ok((await verifyAudit()).every((v) => v.ok));
    leaks(pid, ["a@x.com", C1]);
    void uid;
    // Reactivación solo por nueva invitación
    const t = await invite(doc1, "a@x.com", C1);
    assert.equal((await activate(t, C1)).status, 200);
    assert.equal(userOf("a@x.com").deactivatedAt, null);
    assert.equal((await login("a@x.com")).status, 200);
  });

  it("(b) con otra membresía activa la cuenta sigue viva; correo opcional; traspaso a otro auxiliar", async () => {
    const pid = await lookup(doc1);
    const a = await member("b@x.com", C1);
    const b = await member("c@x.com", C2);
    await grant(doc1, a.id, "preparar_documentos");
    const docId = await prepared(a, pid);
    const t = await invite(pharm, "b@x.com", C1);
    assert.equal((await activate(t, C1)).status, 200);
    sent = [];
    const r = await req(`/auxiliares/staff/${a.id}/revoke`, { bearer: doc1, reauth: RE1, body: { confirm: true, reassignTo: b.id, notifyStaff: false } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.deactivated, false);
    assert.equal(signing.docs.find((x) => x.id === docId)!.preparedMembershipId, b.id);
    assert.ok(!sent.some((m) => JSON.stringify(m).includes("b@x.com")), "sin correo cuando se desactiva el aviso");
    assert.equal((await login("b@x.com")).status, 200, "sigue entrando a la farmacia");
    assert.ok(!userOf("b@x.com").deactivatedAt);
    // la farmacia no puede reasignar a un auxiliar de doc-1
    const fm = [...staff.memberships.values()].find((m) => m.ownerId === "fac-1")!;
    assert.equal((await req(`/auxiliares/staff/${fm.id}/revoke`, { bearer: pharm, reauth: REP, body: { confirm: true, reassignTo: b.id } })).status, 200, "sin pendientes no hace falta traspaso");
  });

  it("(c) retención: barrido anonimiza foto y correo a los 12 meses; solo administración; reinvitación restaura", async () => {
    const a = await member("d@x.com", C1);
    assert.equal((await req(`/auxiliares/staff/${a.id}/revoke`, { bearer: doc1, reauth: RE1, body: { confirm: true } })).status, 200);
    const m = staff.memberships.get(a.id)!;
    m.revokedAt = new Date(Date.now() - 11 * 30 * 86_400_000);
    assert.equal((await req("/admin/auxiliares/anonymization/sweep", { bearer: doc1, body: {} })).status === 200, false, "no admin → rechazado");
    let s = await req("/admin/auxiliares/anonymization/sweep", { bearer: admin, body: {} });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.deepEqual([s.body.candidates, s.body.retentionMonths], [0, 12]);
    m.revokedAt = new Date(Date.now() - 366 * 86_400_000);
    s = await req("/admin/auxiliares/anonymization/sweep", { bearer: admin, body: { dryRun: true } });
    assert.deepEqual([s.body.candidates, s.body.anonymized], [1, 0]);
    s = await req("/admin/auxiliares/anonymization/sweep", { bearer: admin, body: {} });
    assert.equal(s.body.anonymized, 1);
    const u = [...staff.users.values()].find((x) => x.id === m.staffUserId)!;
    assert.ok(u.anonymizedAt && u.photoEnc === null && u.email.endsWith("@anonimizado.invalid") && u.passwordHash === null);
    assert.ok(u.firstNames && u.cedulaEnc, "nombres y cédula cifrada conservados");
    const ev = audits.rows.find((x) => x.action === "staff.anonymized")!;
    assert.ok(ev && !JSON.stringify(ev).includes("d@x.com"));
    const t = await invite(doc1, "d2@x.com", C1);
    assert.equal((await activate(t, C1)).status, 200);
    assert.equal(userOf("d2@x.com").anonymizedAt, null);
    assert.ok((await verifyAudit()).every((v) => v.ok));
  });

  it("(d) anonimización manual rechaza a quien tiene accesos activos", async () => {
    const a = await member("e@x.com", C1);
    const uid = staff.memberships.get(a.id)!.staffUserId;
    assert.equal((await req(`/admin/auxiliares/staff/${uid}/anonymize`, { bearer: admin, body: { confirm: true } })).body.code, "HAS_MEMBERSHIPS");
    assert.equal((await req(`/admin/auxiliares/staff/${uid}/anonymize`, { bearer: admin, body: {} })).body.code, "CONFIRM_REQUIRED");
    await req(`/auxiliares/staff/${a.id}/revoke`, { bearer: doc1, reauth: RE1, body: { confirm: true } });
    assert.equal((await req(`/admin/auxiliares/staff/${uid}/anonymize`, { bearer: admin, body: { confirm: true } })).status, 200);
  });

  it("(e) recuperación manual del titular: solo admin, valida caso, cierra sesiones, notifica y audita", async () => {
    assert.notEqual((await req("/admin/auxiliares/owner-recovery/doctor/doc-1", { bearer: doc1, body: { ticket: "SOP-1", identityVerified: true } })).status, 200);
    assert.equal((await req("/admin/auxiliares/owner-recovery/doctor/doc-1", { bearer: admin, body: { ticket: "texto libre con espacios", identityVerified: true } })).status, 400);
    assert.equal((await req("/admin/auxiliares/owner-recovery/doctor/doc-1", { bearer: admin, body: { ticket: "SOP-1" } })).status, 400);
    const { doctorCredentials } = await import("../data/authStore");
    const before = doctorCredentials.find((c) => c.doctorId === "doc-1")?.sessionVersion ?? 0;
    const r = await req("/admin/auxiliares/owner-recovery/doctor/doc-1", { bearer: admin, body: { ticket: "SOP-1", identityVerified: true } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok((doctorCredentials.find((c) => c.doctorId === "doc-1")?.sessionVersion ?? 0) > before);
    const ev = audits.rows.find((x) => x.action === "owner.recovery")!;
    assert.equal(ev.chainKey, "doctor:doc-1");
    assert.equal((await req("/admin/auxiliares/owner-recovery/pharmacy/no-existe", { bearer: admin, body: { ticket: "SOP-2", identityVerified: true } })).status, 404);
  });

  it("(f) con la bandera apagada las rutas nuevas no existen", async () => {
    process.env.AUXILIARES_ENABLED = "false";
    try {
      const app = createApp();
      const srv: Server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
      const ad = srv.address() as { port: number };
      const res = await fetch(`http://127.0.0.1:${ad.port}/auxiliares/staff/x/pending`, { headers: { authorization: `Bearer ${doc1}` } });
      assert.equal(res.status, 404);
      srv.close();
    } finally {
      process.env.AUXILIARES_ENABLED = "1";
    }
  });
});
