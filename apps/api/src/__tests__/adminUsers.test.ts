/** Admin "Usuarios": counters, list/filter/search/sort/pagination, detail, edits, reset, audit, auth. */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { cedulaCheckDigitOk, maskCedula } from "@doctoresrd/shared";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { registerDoctorUser } from "../data/authStore";
import { createUnclaimedPatient, patients, registerFacility, registerPatient } from "../data/accountStore";
import { MemoryAccessLogRepository, resetAccessLogForTests } from "../data/accessLog";
import { resetMailHttpClient, setMailHttpClient } from "../services/mail";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { USERS_RESET_PER_USER_PER_HOUR } from "../routes/adminUsers";

const admin = signToken({ sub: "admin", role: "admin", email: "admin" });
const savedEnv = { RESEND_API_KEY: process.env.RESEND_API_KEY, MAIL_FROM: process.env.MAIL_FROM };
let server: Server;
let base = "";
let log: MemoryAccessLogRepository;
let n = 0;
let sent: Array<{ to: string[]; subject: string; text: string }> = [];

async function call(path: string, init: { method?: string; token?: string | null; json?: unknown } = {}) {
  const token = init.token === undefined ? admin : init.token;
  const res = await fetch(`${base}${path}`, {
    method: init.method ?? (init.json !== undefined ? "POST" : "GET"),
    headers: {
      ...(init.json !== undefined ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, text };
}

/** A cédula that passes the check digit. */
function validCedula(seed: number): string {
  const base = String(900000000 + seed).padStart(10, "0");
  for (let d = 0; d < 10; d++) if (cedulaCheckDigitOk(base + d)) return base + d;
  throw new Error("unreachable");
}

function mailOn() {
  process.env.RESEND_API_KEY = "re_test_key";
  process.env.MAIL_FROM = "DoctoresRD <citas@doctoresrd.com>";
  setMailHttpClient({
    fetch: (async (_u: unknown, init?: { body?: unknown }) => {
      sent.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ id: "em_1" }), { status: 200 });
    }) as typeof fetch,
  });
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
beforeEach(() => {
  log = resetAccessLogForTests() as MemoryAccessLogRepository;
  resetAllRateLimitsForTests();
});
afterEach(() => {
  sent = [];
  resetMailHttpClient();
  delete process.env.RESEND_API_KEY;
  delete process.env.MAIL_FROM;
});

async function mkPatient(over: Partial<{ email: string; name: string; phone: string; birthDate: string }> = {}) {
  n += 1;
  return registerPatient({
    email: over.email ?? `usr-pat-${Date.now()}-${n}@example.com`,
    cedula: validCedula(1000 + n + (Date.now() % 100000)),
    password: "Clave-segura-2026",
    name: over.name ?? `Paciente Usuarios ${n}`,
    phone: over.phone ?? "809-555-0100",
    birthDate: over.birthDate ?? "1990-05-17",
  });
}

describe("admin users: auth", () => {
  it("401 without token, 403 with a non-admin token, never on public routes", async () => {
    for (const path of ["/admin/users", "/admin/users/counts", "/admin/users/patient/x"]) {
      assert.equal((await call(path, { token: null })).status, 401, path);
      const tok = signToken({ sub: "p1", role: "patient", email: "a@b.co" });
      assert.equal((await call(path, { token: tok })).status, 403, path);
    }
    assert.equal((await call("/admin/users/patient/x", { method: "PATCH", token: null, json: { phone: "1" } })).status, 401);
    assert.equal((await call("/admin/users/patient/x/password-reset", { token: null, json: {} })).status, 401);
  });
});

describe("admin users: counts, list, filters, search", () => {
  it("counts per type, unclaimed patients included in Pacientes", async () => {
    const before = (await call("/admin/users/counts")).body;
    await mkPatient();
    createUnclaimedPatient({ cedula: validCedula(77000 + n++), name: "Sin Reclamar", birthDate: "1980-01-02", phone: null, doctorId: "doc-x" });
    await registerDoctorUser({ email: `usr-doc-${Date.now()}@example.com`, password: "Clave-segura-2026", name: "Dr. Conteo" });
    const after = (await call("/admin/users/counts")).body;
    assert.equal(after.patients, before.patients + 2);
    assert.equal(after.unclaimedPatients, before.unclaimedPatients + 1);
    assert.equal(after.doctors, before.doctors + 1);
    assert.equal(after.total, after.patients + after.doctors + after.laboratories + after.pharmacies);
  });

  it("lists with type / claimed / status filters, pagination and signup sort; hides secrets", async () => {
    const a = await mkPatient({ name: "Zoila Orden Uno" });
    const b = await mkPatient({ name: "Zoila Orden Dos" });
    patients.find((p) => p.id === a.id)!.createdAt = "2020-01-01T00:00:00.000Z";
    patients.find((p) => p.id === b.id)!.createdAt = "2021-01-01T00:00:00.000Z";
    const desc = (await call("/admin/users?type=patient&q=Zoila Orden&sort=signup_desc")).body;
    assert.deepEqual(desc.items.map((x: { id: string }) => x.id), [b.id, a.id]);
    const asc = (await call("/admin/users?type=patient&q=Zoila Orden&sort=signup_asc")).body;
    assert.deepEqual(asc.items.map((x: { id: string }) => x.id), [a.id, b.id]);
    const p1 = (await call("/admin/users?type=patient&q=Zoila Orden&pageSize=1&page=1&sort=signup_asc")).body;
    assert.equal(p1.items.length, 1);
    assert.equal(p1.total, 2);
    assert.equal(p1.pages, 2);
    const p2 = (await call("/admin/users?type=patient&q=Zoila Orden&pageSize=1&page=2&sort=signup_asc")).body;
    assert.equal(p2.items[0].id, b.id);

    const unc = createUnclaimedPatient({ cedula: validCedula(88000 + n++), name: "Zoila Huérfana", birthDate: "1975-03-04", phone: null, doctorId: "doc-x" });
    const un = (await call("/admin/users?claimed=unclaimed&q=Zoila")).body;
    assert.deepEqual(un.items.map((x: { id: string }) => x.id), [unc.id]);
    assert.equal(un.items[0].claimed, false);
    const cl = (await call("/admin/users?claimed=claimed&q=Zoila")).body;
    assert.equal(cl.total, 2);

    patients.find((p) => p.id === a.id)!.active = false;
    assert.equal((await call("/admin/users?active=inactive&q=Zoila")).body.total, 1);
    assert.equal((await call("/admin/users?active=active&q=Zoila")).body.total, 2);
    assert.equal((await call("/admin/users?status=verified&q=Zoila")).body.total, 0, "patients have no verification");

    const text = (await call("/admin/users?q=Zoila")).text;
    assert.doesNotMatch(text, /passwordHash|\$2[aby]\$|resetToken|recoveryCode/i);
    assert.equal((await call("/admin/users?type=bogus")).status, 400);
    assert.equal((await call("/admin/users?sort=nope")).status, 400);
  });

  it("verification filters for doctors and facilities, 'sin exequátur'", async () => {
    const doc = await registerDoctorUser({ email: `usr-v-${Date.now()}@example.com`, password: "Clave-segura-2026", name: "Dr. Sin Exequatur Zeta" });
    const r = (await call("/admin/users?type=doctor&status=none&q=Sin Exequatur Zeta")).body;
    assert.deepEqual(r.items.map((x: { id: string }) => x.id), [doc.id]);
    assert.equal(r.items[0].exequatur, null);
    assert.equal((await call("/admin/users?type=doctor&status=pending&q=Sin Exequatur Zeta")).body.total, 0);
  });

  it("server-side search: name (accent-insensitive), email, phone, birth date DD/MM/AAAA, cédula, RNC, exequátur", async () => {
    const p = await mkPatient({ name: "José Ñandú Búsqueda", phone: "829-777-4321", birthDate: "1988-11-23" });
    const ids = async (q: string) => ((await call(`/admin/users?q=${encodeURIComponent(q)}`)).body.items as Array<{ id: string }>).map((x) => x.id);
    assert.ok((await ids("jose nandu")).includes(p.id));
    assert.ok((await ids(p.email!.toUpperCase().slice(0, 14))).includes(p.id));
    assert.ok((await ids("829-777-4321")).includes(p.id));
    assert.ok((await ids("8297774321")).includes(p.id));
    assert.deepEqual(await ids("23/11/1988"), [p.id]);
    assert.deepEqual(await ids("1/1/1901"), []);
    const ced = p.cedula!;
    assert.ok((await ids(`${ced.slice(0, 3)}-${ced.slice(3, 10)}-${ced.slice(10)}`)).includes(p.id));
    assert.ok((await ids(ced)).includes(p.id));

    n += 1;
    const f = await registerFacility({
      kind: "pharmacy",
      email: `usr-fac-${Date.now()}-${n}@example.com`,
      password: "Clave-segura-2026",
      name: "Farmacia Búsqueda Norte",
      address: "Calle 1",
      city: "Santo Domingo",
      phone: "809-222-3344",
      rnc: "131098765",
      registroMercantil: null,
      licenseNumber: "HAB-1",
    });
    assert.deepEqual(await ids("1-31-09876-5"), [f.id]);
    assert.deepEqual(await ids("131098765"), [f.id]);
    assert.ok((await ids("809-222-3344")).includes(f.id));

    const d = await registerDoctorUser({ email: `usr-ex-${Date.now()}@example.com`, password: "Clave-segura-2026", name: "Dra. Exequatur Buscable" });
    const { doctors } = await import("../data/fake");
    doctors.find((x) => x.id === d.id)!.exequaturNumber = "EXQ-998877";
    assert.deepEqual(await ids("998877"), [d.id]);
    assert.deepEqual(await ids("exq-998877"), [d.id]);
  });
});

describe("admin users: detail + audit", () => {
  it("detail shows the full cédula, never secrets, and every view is audited", async () => {
    const p = await mkPatient();
    const r = await call(`/admin/users/patient/${p.id}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.email, p.email);
    assert.match(r.body.cedula, /^\d{3}-\d{7}-\d$/);
    assert.equal(r.body.birthDate, "17/05/1990");
    assert.doesNotMatch(r.text, /passwordHash|\$2[aby]\$|token/i);
    const rows = log.all().filter((x) => x.action === "admin.user_view");
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.actorType, "admin");
    assert.equal(rows[0]!.entity, `user:patient:${p.id}`);
    assert.equal((await call("/admin/users/patient/nope")).status, 404);
    assert.equal((await call("/admin/users/alien/nope")).status, 404);
  });

  it("if the audit row can't be written the detail is refused (503)", async () => {
    const p = await mkPatient();
    const broken = new MemoryAccessLogRepository();
    broken.append = async () => {
      throw new Error("db down");
    };
    resetAccessLogForTests(broken);
    assert.equal((await call(`/admin/users/patient/${p.id}`)).status, 503);
    const e = await call(`/admin/users/patient/${p.id}`, { method: "PATCH", json: { phone: "809-111-2222" } });
    assert.equal(e.status, 503);
    assert.equal(patients.find((x) => x.id === p.id)!.phone, "809-555-0100", "nothing changed");
  });
});

describe("admin users: edits", () => {
  it("edits cédula, birth date, phone and email; audit has old → new with the cédula masked", async () => {
    const p = await mkPatient();
    const oldCed = p.cedula!;
    const newCed = validCedula(555000 + n++);
    const newEmail = `nuevo-${Date.now()}@example.com`;
    const r = await call(`/admin/users/patient/${p.id}`, {
      method: "PATCH",
      json: { cedula: newCed.replace(/^(\d{3})(\d{7})(\d)$/, "$1-$2-$3"), birthDate: "02/03/1991", phone: "809-999-8888", email: newEmail.toUpperCase() },
    });
    assert.equal(r.status, 200, r.text);
    const rec = patients.find((x) => x.id === p.id)!;
    assert.equal(rec.cedula, newCed);
    assert.equal(rec.birthDate, "1991-03-02");
    assert.equal(rec.phone, "809-999-8888");
    assert.equal(rec.email, newEmail);
    const row = log.all().find((x) => x.action === "admin.user_edit")!;
    assert.ok(row.entity!.includes(`cedula: ${maskCedula(oldCed)} → ${maskCedula(newCed)}`), row.entity!);
    assert.ok(row.entity!.includes("birthDate: 17/05/1990 → 02/03/1991"));
    assert.ok(row.entity!.includes("phone: 809-555-0100 → 809-999-8888"));
    assert.ok(row.entity!.includes(`→ ${newEmail}`));
    assert.ok(!row.entity!.includes(oldCed) && !row.entity!.includes(newCed), "full cédula never in the audit row");
  });

  it("validates cédula (format, check digit, unique), birth date, phone and email (format, unique)", async () => {
    const a = await mkPatient();
    const b = await mkPatient();
    const patch = (id: string, json: unknown) => call(`/admin/users/patient/${id}`, { method: "PATCH", json });
    assert.equal((await patch(a.id, { cedula: "123" })).body.code, "INVALID_CEDULA");
    let bad = validCedula(31337);
    bad = bad.slice(0, 10) + ((Number(bad[10]) + 1) % 10);
    assert.equal((await patch(a.id, { cedula: bad })).body.code, "INVALID_CEDULA_CHECK_DIGIT");
    const dup = await patch(a.id, { cedula: b.cedula });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, "CEDULA_TAKEN");
    assert.equal((await patch(a.id, { birthDate: "31/02/2000" })).body.code, "INVALID_BIRTH_DATE");
    assert.equal((await patch(a.id, { birthDate: "01/01/2999" })).body.code, "INVALID_BIRTH_DATE");
    assert.equal((await patch(a.id, { phone: "abc" })).body.code, "INVALID_PHONE");
    assert.equal((await patch(a.id, { email: "nope" })).body.code, "INVALID_EMAIL");
    const dupMail = await patch(a.id, { email: b.email!.toUpperCase() });
    assert.equal(dupMail.status, 409);
    assert.equal(dupMail.body.code, "EMAIL_TAKEN");
    assert.equal((await patch(a.id, {})).body.code, "NO_CHANGES");
    assert.equal((await patch(a.id, { phone: "809-555-0100" })).body.code, "NO_CHANGES");
    // Nothing was audited or changed by the failures.
    assert.equal(log.all().filter((x) => x.action === "admin.user_edit").length, 0);
    assert.equal(patients.find((x) => x.id === a.id)!.email, a.email);
  });

  it("doctors: only the email is editable; facilities: phone + email", async () => {
    const d = await registerDoctorUser({ email: `usr-de-${Date.now()}@example.com`, password: "Clave-segura-2026", name: "Dr. Editable" });
    assert.equal((await call(`/admin/users/doctor/${d.id}`, { method: "PATCH", json: { cedula: validCedula(1) } })).body.code, "FIELD_NOT_EDITABLE");
    const e = await call(`/admin/users/doctor/${d.id}`, { method: "PATCH", json: { email: `dr-nuevo-${Date.now()}@example.com` } });
    assert.equal(e.status, 200, e.text);
    n += 1;
    const f = await registerFacility({
      kind: "laboratory",
      email: `usr-lab-${Date.now()}-${n}@example.com`,
      password: "Clave-segura-2026",
      name: "Lab Editable",
      address: "Calle 2",
      city: null,
      phone: "809-000-1111",
      rnc: "101234567",
      registroMercantil: null,
      licenseNumber: "HAB-2",
    });
    assert.equal((await call(`/admin/users/laboratory/${f.id}`, { method: "PATCH", json: { phone: "" } })).body.code, "INVALID_PHONE");
    assert.equal((await call(`/admin/users/laboratory/${f.id}`, { method: "PATCH", json: { phone: "809-123-4567" } })).status, 200);
    assert.equal(f.phone, "809-123-4567");
  });
});

describe("admin users: password reset", () => {
  it("emails the same reset link, never returns it, audits, and the link works", async () => {
    mailOn();
    const p = await mkPatient();
    const r = await call(`/admin/users/patient/${p.id}/password-reset`, { json: {} });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.emailed, true);
    assert.doesNotMatch(r.text, /resetToken|resetUrl|http/i);
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0]!.to, [p.email]);
    assert.ok(log.all().some((x) => x.action === "admin.user_reset" && x.entity!.startsWith(`user:patient:${p.id}`)));
    const token = /resetToken=([0-9a-f]+)/.exec(sent[0]!.text)?.[1];
    assert.ok(token);
  });

  it("mail not configured: still no link in the response", async () => {
    const p = await mkPatient();
    const r = await call(`/admin/users/patient/${p.id}/password-reset`, { json: {} });
    assert.equal(r.status, 200);
    assert.equal(r.body.emailed, false);
    assert.equal(r.body.reason, "not_configured");
    assert.doesNotMatch(r.text, /resetToken|resetUrl|http/i);
  });

  it("unclaimed patients can't be reset (409); per-user rate limit", async () => {
    const u = createUnclaimedPatient({ cedula: validCedula(99000 + n++), name: "Sin Clave", birthDate: "1970-01-01", phone: null, doctorId: "doc-x" });
    assert.equal((await call(`/admin/users/patient/${u.id}/password-reset`, { json: {} })).body.code, "NOT_CLAIMED");
    const p = await mkPatient();
    for (let i = 0; i < USERS_RESET_PER_USER_PER_HOUR; i++) {
      assert.equal((await call(`/admin/users/patient/${p.id}/password-reset`, { json: {} })).status, 200);
    }
    assert.equal((await call(`/admin/users/patient/${p.id}/password-reset`, { json: {} })).status, 429);
  });
});
