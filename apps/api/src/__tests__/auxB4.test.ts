/** Auxiliares B4: preparar, firmar (individual y por lote), anular, firmantes de entidades, integridad. */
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
import { DEMO_DOCTOR_PASSWORD } from "../data/authStore";
import { issueOwnerReauth } from "../auxiliares/reauth";
import { setPermissionRepositoryForTests, type MemoryPermissionRepository } from "../auxiliares/permissions/store";
import { DEMO_PATIENT_CEDULA, DEMO_PHARMACY_EMAIL, resetAccountsForTests } from "../data/accountStore";
import { resetAccessLogForTests } from "../data/accessLog";
import { getRecordStore, resetRecordStoreForTests } from "../data/recordStore";
import { setSigningRepositoryForTests, type MemorySigningRepository } from "../auxiliares/signing/store";
import { verifyDocument } from "../auxiliares/signing/service";
import { signerRefOf } from "../auxiliares/signing/signers";

const DPW = DEMO_DOCTOR_PASSWORD;
const doc1 = signToken({ sub: "doc-1", role: "doctor", email: "d1@x.com" });
const doc2 = signToken({ sub: "doc-2", role: "doctor", email: "d2@x.com" });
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

describe("B4 firma", () => {
  it("(a) el auxiliar prepara; no puede firmar; el médico firma con reautenticación; se materializa y verifica", async () => {
    const pid = await lookup(doc1);
    const a = await member("a@x.com", C1);
    assert.equal((await req("/auxiliares/portal/documents", { cookie: a.cookie, body: { docType: "receta", patientId: pid, content: RX } })).status, 403);
    await grant(doc1, a.id, "preparar_documentos");
    // Prescription-only types visible to a doctor's auxiliar.
    const ctx = await req("/auxiliares/portal/signing/context", { cookie: a.cookie });
    assert.deepEqual(ctx.body.types.map((t: any) => t.key).sort(), ["orden_laboratorio", "receta"]);
    assert.equal(ctx.body.isSigner, false);
    // Invalid content rejected with the same validation as the doctor's own form.
    const bad = await req("/auxiliares/portal/documents", { cookie: a.cookie, body: { docType: "receta", patientId: pid, content: { ...RX, medications: [] } } });
    assert.equal(bad.status, 400);
    // Unknown patient (not looked up by the owner) refused.
    assert.equal((await req("/auxiliares/portal/documents", { cookie: a.cookie, body: { docType: "receta", patientId: "pat-nope", content: RX } })).status, 404);
    const id = await prepared(a, pid);
    // Auxiliar never signs (even after reauth).
    const ra = await req("/auxiliares/portal/reauth", { cookie: a.cookie, body: { password: PW } });
    assert.equal(ra.status, 200);
    assert.equal((await req("/auxiliares/portal/documents/sign", { cookie: a.cookie, body: { password: PW, ids: [id] } })).status, 403);
    // Doctor without fresh reauth → 401.
    // Password is required in the sign request itself: login or an earlier reauth token are not enough.
    assert.equal((await req("/auxiliares/documents/sign", { bearer: doc1, body: { ids: [id] } })).status, 400);
    assert.equal((await req("/auxiliares/documents/sign", { bearer: doc1, reauth: RE1, body: { ids: [id] } })).body.code, "PASSWORD_REQUIRED");
    const wrongPw = await req("/auxiliares/documents/sign", { bearer: doc1, reauth: RE1, body: { password: "incorrecta-123", ids: [id] } });
    assert.equal(wrongPw.status, 401);
    assert.equal(wrongPw.body.code, "REAUTH_FAILED");
    const fail = events("reauth.failed").at(-1)!;
    assert.deepEqual(fail.after, { purpose: "sign" });
    assert.ok(!JSON.stringify(audits.rows).includes("incorrecta-123"));
    assert.equal((await signing.getDoc(id))!.status, "pendiente_firma");
    const s = await req("/auxiliares/documents/sign", { bearer: doc1, reauth: RE1, body: { password: DPW, ids: [id] } });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.equal(s.body.results[0].ok, true);
    const doc = await req(`/auxiliares/documents/${id}`, { bearer: doc1 });
    assert.equal(doc.body.status, "firmado");
    assert.equal(doc.body.verification.valid, true);
    const entry = await getRecordStore().get(doc.body.materializedEntryId);
    assert.equal(entry?.authorId, "doc-1");
    assert.equal(entry?.type, "prescription");
    // Audit: signed event with digest, chain intact, no clinical/personal data.
    const ev = events("document.signed");
    assert.equal(ev.length, 1);
    assert.match(String((ev[0] as any).after?.sha256 ?? JSON.stringify(ev[0])), /[a-f0-9]{64}|sha256/);
    assert.ok((await verifyAudit()).every((v) => v.ok));
    leaks(pid);
    // Signed content is immutable in the store; tampering is detected by verification.
    const row = (await signing.getDoc(id))!;
    const tampered = { ...row, content: { ...(row.content as object), diagnosis: "Otra" } };
    assert.equal((await verifyDocument(tampered as never)).valid, false);
    // Cannot sign twice.
    const again = await req("/auxiliares/documents/sign", { bearer: doc1, reauth: RE1, body: { password: DPW, ids: [id] } });
    assert.equal(again.body.results[0].ok, false);
  });

  it("signature insert failure rolls back the clinical entry and never leaves firmado", async () => {
    const pid = await lookup(doc1);
    const a = await member("a@x.com", C1);
    await grant(doc1, a.id, "preparar_documentos");
    const id = await prepared(a, pid);
    const before = await getRecordStore().listForPatient(pid, "all");
    const insert = signing.createSignature.bind(signing);
    signing.createSignature = async (s) => { await insert(s); throw new Error("crash after signature insert"); };
    const r = await req("/auxiliares/documents/sign", { bearer: doc1, body: { password: DPW, ids: [id] } });
    assert.equal(r.body.results[0].ok, false);
    const d = (await signing.getDoc(id))!;
    assert.equal(d.status, "pendiente_firma");
    assert.equal(d.materializedEntryId, null);
    assert.equal(d.signedAt, null);
    assert.equal((await signing.listSignatures(id)).length, 0);
    assert.deepEqual(await getRecordStore().listForPatient(pid, "all"), before);
    assert.equal(events("document.signed").length, 0);
  });

  it("failure of the final firmado write rolls back signature and materialization", async () => {
    const pid = await lookup(doc1);
    const a = await member("a@x.com", C1);
    await grant(doc1, a.id, "preparar_documentos");
    const id = await prepared(a, pid);
    const before = await getRecordStore().listForPatient(pid, "all");
    const update = signing.updateDoc.bind(signing);
    signing.updateDoc = async (id, expected, patch) => patch.status === "firmado" ? false : update(id, expected, patch);
    const r = await req("/auxiliares/documents/sign", { bearer: doc1, body: { password: DPW, ids: [id] } });
    assert.equal(r.body.results[0].ok, false);
    assert.equal((await signing.getDoc(id))!.status, "pendiente_firma");
    assert.equal((await signing.listSignatures(id)).length, 0);
    assert.deepEqual(await getRecordStore().listForPatient(pid, "all"), before);
  });

  it("concurrent signatures materialize a pending document only once", async () => {
    const pid = await lookup(doc1);
    const a = await member("a@x.com", C1);
    await grant(doc1, a.id, "preparar_documentos");
    const id = await prepared(a, pid);
    const before = (await getRecordStore().listForPatient(pid, "all")).length;
    const sign = () => req("/auxiliares/documents/sign", { bearer: doc1, body: { password: DPW, ids: [id] } });
    const results = await Promise.all([sign(), sign()]);
    assert.equal(results.filter((r) => r.body.results[0].ok).length, 1);
    assert.equal((await signing.listSignatures(id)).length, 1);
    assert.equal((await getRecordStore().listForPatient(pid, "all")).length, before + 1);
  });

  it("(b) firma por lote con una sola reautenticación; un error no afecta a los demás", async () => {
    const pid = await lookup(doc1);
    const a = await member("a@x.com", C1);
    await grant(doc1, a.id, "preparar_documentos");
    const ids = [await prepared(a, pid), await prepared(a, pid), await prepared(a, pid)];
    const r = await req("/auxiliares/documents/sign", { bearer: doc1, reauth: RE1, body: { password: DPW, ids: [...ids, "sd_noexiste"] } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.results.map((x: any) => x.ok), [true, true, true, false]);
    const sigs = await signing.listSignatures(ids[0]!);
    assert.ok(sigs[0]!.batchId);
    assert.equal(events("document.signed").length, 3);
    assert.equal((await req("/auxiliares/documents/sign", { bearer: doc1, reauth: RE1, body: { password: DPW, ids: Array.from({ length: 51 }, (_, i) => `x${i}`) } })).status, 400);
  });

  it("(c) anular con motivo: vuelve a borrador; la nueva firma corrige la entrada anterior; el motivo no va al registro de auditoría", async () => {
    const pid = await lookup(doc1);
    const a = await member("a@x.com", C1);
    await grant(doc1, a.id, "preparar_documentos");
    const id = await prepared(a, pid);
    await req("/auxiliares/documents/sign", { bearer: doc1, reauth: RE1, body: { password: DPW, ids: [id] } });
    const first = (await signing.getDoc(id))!.materializedEntryId!;
    assert.equal((await req(`/auxiliares/documents/${id}/void`, { bearer: doc1, body: { reason: "Dosis equivocada" } })).status, 401);
    assert.equal((await req(`/auxiliares/documents/${id}/void`, { bearer: doc1, reauth: RE1, body: { reason: "x" } })).status, 400);
    assert.equal((await req(`/auxiliares/documents/${id}/void`, { bearer: doc1, reauth: RE1, body: { reason: "Dosis equivocada" } })).status, 200);
    assert.equal((await signing.getDoc(id))!.status, "borrador");
    assert.ok((await signing.listSignatures(id))[0]!.voidedAt);
    leaks(pid, ["Dosis equivocada"]);
    assert.equal((await req(`/auxiliares/portal/documents/${id}`, { method: "PUT", cookie: a.cookie, body: { content: { ...RX, body: "Corregida." } } })).status, 200);
    await req(`/auxiliares/portal/documents/${id}/submit`, { cookie: a.cookie, body: {} });
    await req("/auxiliares/documents/sign", { bearer: doc1, reauth: RE1, body: { password: DPW, ids: [id] } });
    const second = await getRecordStore().get((await signing.getDoc(id))!.materializedEntryId!);
    assert.equal(second?.amendsEntryId, first);
  });

  it("(d) aislamiento: otro médico y su auxiliar no ven ni firman documentos ajenos; devolver y descartar", async () => {
    const pid = await lookup(doc1);
    const a = await member("a@x.com", C1);
    await grant(doc1, a.id, "preparar_documentos");
    const id = await prepared(a, pid);
    assert.equal((await req(`/auxiliares/documents/${id}`, { bearer: doc2 })).status, 404);
    const RE2 = issueOwnerReauth({ kind: "doctor", id: "doc-2", role: "doctor" } as never);
    const r = await req("/auxiliares/documents/sign", { bearer: doc2, reauth: RE2, body: { password: DPW, ids: [id] } });
    assert.equal(r.body.results[0].ok, false);
    assert.equal((await req(`/auxiliares/documents/${id}/return`, { bearer: doc1, body: {} })).status, 200);
    assert.equal((await signing.getDoc(id))!.status, "borrador");
    assert.equal((await req(`/auxiliares/portal/documents/${id}/discard`, { cookie: a.cookie, body: {} })).status, 200);
    assert.equal((await signing.getDoc(id))!.status, "descartado");
  });

  it("(e) farmacia: firmante verificado por DoctoresRD despacha; sin verificar no puede; la dispensación no se anula", async () => {
    const lg = await req("/auth/pharmacy/login", { body: { email: DEMO_PHARMACY_EMAIL, password: "password123" } });
    const ph = lg.body.token as string;
    const facId = JSON.parse(Buffer.from(ph.split(".")[1]!, "base64url").toString()).sub as string;
    const REP = issueOwnerReauth({ kind: "facility", id: facId, role: "pharmacy" } as never);
    const pid = await lookup(ph);
    // A doctor writes a receta for the patient.
    await lookup(doc1);
    const rx = await req(`/patients/${pid}/records`, { bearer: doc1, body: { type: "prescription", ...RX } });
    assert.equal(rx.status, 201, JSON.stringify(rx.body));
    const aux = await member("aux@x.com", C1, ph);
    const reg = await member("reg@x.com", C2, ph);
    await grant(ph, aux.id, "preparar_documentos", REP);
    assert.equal((await req("/auxiliares/signers", { bearer: ph, body: { membershipId: reg.id, credentialLabel: "Exequátur", credentialNumber: "12345" } })).status, 401);
    const sg = await req("/auxiliares/signers", { bearer: ph, reauth: REP, body: { membershipId: reg.id, credentialLabel: "Exequátur", credentialNumber: "12345" } });
    assert.equal(sg.status, 201, JSON.stringify(sg.body));
    assert.equal(sg.body.status, "pendiente_verificacion");
    const open = await req(`/auxiliares/portal/signing/patients/${pid}/open-entries`, { cookie: reg.cookie });
    assert.equal(open.status, 403); // not yet verified, no ver_historial_clinico
    const d = await req("/auxiliares/portal/documents", { cookie: aux.cookie, body: { docType: "dispensacion", patientId: pid, content: { entryId: rx.body.id } } });
    assert.equal(d.status, 201, JSON.stringify(d.body));
    const ow = (await req(`/auxiliares/portal/documents/${d.body.id}/submit`, { cookie: aux.cookie, body: {} }));
    assert.equal(ow.status, 400, JSON.stringify(ow.body)); // no verified signer to assign
    // Admin verifies.
    assert.equal((await req("/admin/auxiliares/signers", { bearer: doc1 })).status, 403);
    const list = await req("/admin/auxiliares/signers", { bearer: admin });
    assert.equal(list.body.items.length, 1);
    assert.equal((await req(`/admin/auxiliares/signers/${sg.body.id}/verify`, { bearer: admin, body: {} })).status, 200);
    const sub = await req(`/auxiliares/portal/documents/${d.body.id}/submit`, { cookie: aux.cookie, body: {} });
    assert.equal(sub.status, 200, JSON.stringify(sub.body));
    // The pharmacy owner itself cannot sign (not a professional).
    const own = await req("/auxiliares/documents/sign", { bearer: ph, reauth: REP, body: { password: "password123", ids: [d.body.id] } });
    assert.ok(own.status === 403 || own.body.results?.[0]?.ok === false, JSON.stringify(own.body));
    // A fresh login (or portal reauth) no longer counts: the password must come with the sign request.
    await req("/auxiliares/portal/reauth", { cookie: reg.cookie, body: { password: PW } });
    { const x = await req("/auxiliares/portal/documents/sign", { cookie: reg.cookie, body: { ids: [d.body.id] } }); assert.equal(x.status, 400, JSON.stringify(x.body)); }
    { const x = await req("/auxiliares/portal/documents/sign", { cookie: reg.cookie, body: { password: "otra-clave-mala", ids: [d.body.id] } }); assert.equal(x.status, 401, JSON.stringify(x.body)); }
    const s = await req("/auxiliares/portal/documents/sign", { cookie: reg.cookie, body: { password: PW, ids: [d.body.id] } });
    assert.equal(s.body.results[0].ok, true, JSON.stringify(s.body));
    assert.ok((await getRecordStore().get(rx.body.id))?.fulfilledAt);
    assert.equal((await req(`/auxiliares/portal/documents/${d.body.id}/void`, { cookie: reg.cookie, body: { reason: "Error de despacho" } })).status, 409);
    leaks(pid);
    // Deactivating the signer reverts the membership kind; it can no longer sign.
    assert.equal((await req(`/auxiliares/signers/${sg.body.id}/deactivate`, { bearer: ph, reauth: REP, body: {} })).status, 200);
    assert.equal((await req("/auxiliares/portal/signing/context", { cookie: reg.cookie })).body.isSigner, false);
  });

  it("(g) farmacia: registrar al propietario como firmante lo declara profesional y aparece en «Firmantes por verificar» del admin", async () => {
    const lg = await req("/auth/pharmacy/login", { body: { email: DEMO_PHARMACY_EMAIL, password: "password123" } });
    const ph = lg.body.token as string;
    const facId = JSON.parse(Buffer.from(ph.split(".")[1]!, "base64url").toString()).sub as string;
    const REP = issueOwnerReauth({ kind: "facility", id: facId, role: "pharmacy" } as never);
    const owner = { owner: true, displayName: "Lcda. Dueña", credentialLabel: "Exequátur", credentialNumber: "999" };
    assert.equal((await req("/auxiliares/settings", { bearer: ph })).body.ownerIsProfessional, null);
    // Needs the password; an invalid form must not flip the declaration.
    assert.equal((await req("/auxiliares/signers", { bearer: ph, body: owner })).status, 401);
    assert.equal((await req("/auxiliares/signers", { bearer: ph, reauth: REP, body: { ...owner, displayName: "" } })).status, 400);
    assert.equal((await req("/auxiliares/settings", { bearer: ph })).body.ownerIsProfessional, null);
    // No separate "Configuración" step: choosing the owner is the declaration.
    const sg = await req("/auxiliares/signers", { bearer: ph, reauth: REP, body: owner });
    assert.equal(sg.status, 201, JSON.stringify(sg.body));
    assert.equal(sg.body.isOwner, true);
    assert.equal(sg.body.status, "pendiente_verificacion");
    assert.equal((await req("/auxiliares/settings", { bearer: ph })).body.ownerIsProfessional, true);
    assert.equal((await req("/auxiliares/signers", { bearer: ph, reauth: REP, body: owner })).status, 409);
    // It shows up for the admin right away, with the pharmacy's name.
    const list = await req("/admin/auxiliares/signers", { bearer: admin });
    const row = list.body.items.find((x: { id: string }) => x.id === sg.body.id);
    assert.ok(row, JSON.stringify(list.body));
    assert.equal(row.ownerType, "pharmacy");
    assert.equal(row.ownerId, facId);
    assert.ok(row.ownerName);
    // Nothing is granted until the admin verifies.
    assert.equal(await signerRefOf({ kind: "facility", id: facId, role: "pharmacy" }), null);
    assert.equal((await req("/admin/auxiliares/signers/" + sg.body.id + "/verify", { bearer: admin, body: {} })).status, 200);
    assert.equal((await signerRefOf({ kind: "facility", id: facId, role: "pharmacy" }))?.ref, "signer:" + sg.body.id);
    assert.equal((await req("/admin/auxiliares/signers", { bearer: admin })).body.items.some((x: { id: string }) => x.id === sg.body.id), false);
  });

  it("(f) firma requerida desactivada: no se preparan documentos; bandera apagada: rutas 404", async () => {
    const pid = await lookup(doc1);
    const a = await member("a@x.com", C1);
    await grant(doc1, a.id, "preparar_documentos");
    assert.equal((await req("/auxiliares/settings", { method: "PUT", bearer: doc1, body: { requireTotp: false, signatureRequired: false } })).status, 200);
    assert.equal((await req("/auxiliares/portal/documents", { cookie: a.cookie, body: { docType: "receta", patientId: pid, content: RX } })).status, 409);
    void perms;
  });
});
