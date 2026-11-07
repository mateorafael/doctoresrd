/**
 * Dependientes (menores de 18): creation rules (age < 18 on the DR calendar, optional cédula),
 * guardian patient + doctor flows, audit, the 18th-birthday boundary (also under other server time
 * zones), and "Migrar a cuenta común" (server-side age rule, records kept, guardian link removed).
 */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  addDaysToDateKey,
  cedulaCheckDigitOk,
  drAgeFromBirthDate,
  drTodayKey,
  isDependentAge,
  isMigratableAge,
  type AccessLogEntry,
} from "@doctoresrd/shared";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { createDependent, getPatient, guardianError, patients, registerPatient, resetAccountsForTests } from "../data/accountStore";
import { MemoryAccessLogRepository, resetAccessLogForTests, type AccessLogInput } from "../data/accessLog";
import { resetRecordStoreForTests } from "../data/recordStore";
import { resetPatientTagHistoryForTests } from "../data/patientTagHistory";
import { getDoctor } from "../data/fake";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { setMediaStore, type MediaStore } from "../services/media";
import { resetLoginFailEventsForTests } from "../routes/auth";

type Res = { status: number; body: any };

class FlakyAccessLog extends MemoryAccessLogRepository {
  failActions = new Set<string>();
  override async append(input: AccessLogInput): Promise<AccessLogEntry> {
    if (this.failActions.has(input.action)) throw new Error("db down");
    return super.append(input);
  }
}

const memoryMedia = {
  storage: "database",
  async save(input: { baseUrl: string }) {
    return { id: "img-1", url: `${input.baseUrl}/media/img-1` };
  },
  async get() {
    return null;
  },
} as unknown as MediaStore;
const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

let server: Server;
let base = "";
let log: FlakyAccessLog;

async function call(path: string, init: { method?: string; token?: string; json?: unknown } = {}): Promise<Res> {
  const res = await fetch(`${base}${path}`, {
    method: init.method ?? (init.json !== undefined ? "POST" : "GET"),
    headers: {
      ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const doctorToken = (id = "doc-1") => signToken({ sub: id, role: "doctor", email: `${id}@example.com` });
const PW = "Clave-segura-2026";

function validCedula(first10: string): string {
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let n = Number(first10[i]) * (i % 2 === 0 ? 1 : 2);
    if (n > 9) n -= 9;
    sum += n;
  }
  return `${first10}${(10 - (sum % 10)) % 10}`;
}
let seq = 0;
const nextCedula = () => validCedula(String(4100000000 + ++seq * 7919).padStart(10, "0"));

/** YYYY-MM-DD: the DR date `years` years ago, shifted by `days` (negative = earlier). */
function drBirth(years: number, days = 0): string {
  const today = drTodayKey();
  const y = Number(today.slice(0, 4)) - years;
  let key = `${y}-${today.slice(5)}`;
  if (new Date(`${key}T00:00:00Z`).toISOString().slice(0, 10) !== key) key = `${y}-02-28`; // Feb 29
  return addDaysToDateKey(key, days);
}

async function guardian(name = "Madre Tutora"): Promise<{ id: string; token: string; email: string }> {
  const email = `tutor-${++seq}-${Date.now()}@example.com`;
  const p = await registerPatient({ email, cedula: nextCedula(), password: PW, name, phone: null, birthDate: "1985-01-01" });
  const r = await call("/auth/patient/login", { json: { email, password: PW } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { id: p.id, token: r.body.token, email };
}

let doc2Status: string | undefined;
before(async () => {
  // doc-2 is a second verified doctor (demo data has only doc-1 verified).
  doc2Status = getDoctor("doc-2")!.verificationStatus;
  getDoctor("doc-2")!.verificationStatus = "verified";
  setMediaStore(memoryMedia);
  const app = createApp();
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  base = `http://127.0.0.1:${addr.port}`;
});
after(async () => {
  getDoctor("doc-2")!.verificationStatus = doc2Status as "pending";
  setMediaStore(null);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
beforeEach(() => {
  resetAllRateLimitsForTests();
  resetLoginFailEventsForTests();
  resetAccountsForTests();
  log = resetAccessLogForTests(new FlakyAccessLog()) as FlakyAccessLog;
  resetRecordStoreForTests();
  resetPatientTagHistoryForTests();
});

describe("age rule (Dominican calendar, UTC-4)", () => {
  it("the 18th birthday starts at 00:00 DR time: 03:59:59Z is still 17, 04:00:00Z is 18", () => {
    const b = "2008-10-16";
    const before = new Date("2026-10-16T03:59:59.999Z"); // 23:59:59 on Oct 15 in DR
    const at = new Date("2026-10-16T04:00:00.000Z"); // 00:00 on Oct 16 in DR
    assert.equal(drAgeFromBirthDate(b, before), 17);
    assert.equal(isDependentAge(b, before), true);
    assert.equal(isMigratableAge(b, before), false);
    assert.equal(drAgeFromBirthDate(b, at), 18);
    assert.equal(isDependentAge(b, at), false);
    assert.equal(isMigratableAge(b, at), true);
  });
  it("unknown / future birth dates are neither minors nor adults", () => {
    assert.equal(isDependentAge(null), false);
    assert.equal(isMigratableAge(null), false);
    assert.equal(isDependentAge("2999-01-01"), false);
  });
  it("leap-day birthdays turn 18 on Mar 1 (non-leap) / Feb 29 (leap) DR", () => {
    assert.equal(isMigratableAge("2008-02-29", new Date("2026-02-28T12:00:00Z")), false);
    assert.equal(isMigratableAge("2008-02-29", new Date("2026-03-01T12:00:00Z")), true);
  });
});

describe("guardian patient", () => {
  it("creates a dependent without cédula (no login), lists it, reads its record (audited)", async () => {
    const g = await guardian();
    const r = await call("/patients/me/dependents", { token: g.token, json: { name: "  Niña   Pérez ", birthDate: drBirth(10), photoBase64: PNG_1PX } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.name, "Niña Pérez");
    assert.equal(r.body.cedula, "");
    assert.equal(r.body.age, 10);
    assert.equal(r.body.canMigrate, false);
    assert.ok(r.body.photoUrl);
    const dep = getPatient(r.body.id)!;
    assert.equal(dep.isDependent, true);
    assert.equal(dep.guardianPatientId, g.id);
    assert.equal(dep.email, null);
    assert.equal(dep.passwordHash, null);
    assert.equal(dep.cedula, null);
    const list = await call("/patients/me/dependents", { token: g.token });
    assert.deepEqual(list.body.map((x: { id: string }) => x.id), [dep.id]);
    const rec = await call(`/patients/me/dependents/${dep.id}/record`, { token: g.token });
    assert.equal(rec.status, 200, JSON.stringify(rec.body));
    assert.equal(rec.body.patient.id, dep.id);
    assert.equal(rec.body.patient.dependent.guardianKind, "patient");
    assert.equal(rec.body.patient.dependent.guardianName, "Madre Tutora");
    assert.equal(rec.body.patient.dependent.canMigrate, false);
    const rows = log.all().filter((x) => x.patientId === dep.id).map((x) => `${x.actorType}:${x.action}`);
    assert.deepEqual(rows, ["patient:patient.create", "patient:record.view"]);
    // The dependent can't log in and nobody else can read it.
    const other = await guardian("Otro Tutor");
    assert.equal((await call(`/patients/me/dependents/${dep.id}/record`, { token: other.token })).status, 404);
    assert.equal((await call("/patients/me/dependents", { token: other.token })).body.length, 0);
  });

  it("validates: age < 18 (18th birthday today is an adult), future dates, name, cédula format / check digit / unique, photo", async () => {
    const g = await guardian();
    const post = (json: unknown) => call("/patients/me/dependents", { token: g.token, json });
    assert.equal((await post({ name: "Joven Adulto", birthDate: drBirth(18) })).body.code, "NOT_A_MINOR");
    assert.equal((await post({ name: "Joven Adulto", birthDate: drBirth(25) })).body.code, "NOT_A_MINOR");
    assert.equal((await post({ name: "Casi Adulto", birthDate: drBirth(18, 1) })).status, 201, "turns 18 tomorrow: still a minor today");
    assert.equal((await post({ name: "Futuro Niño", birthDate: "2999-01-01" })).body.code, "INVALID_BIRTH_DATE");
    assert.equal((await post({ name: "Sin Fecha" })).body.code, "INVALID_BIRTH_DATE");
    assert.equal((await post({ name: "Al", birthDate: drBirth(5) })).body.code, "INVALID_NAME");
    const bad = nextCedula();
    assert.equal((await post({ name: "Cédula Mala", birthDate: drBirth(5), cedula: "123" })).body.code, "INVALID_CEDULA");
    assert.equal((await post({ name: "Cédula Mala", birthDate: drBirth(5), cedula: bad.slice(0, 10) + ((Number(bad[10]) + 1) % 10) })).body.code, "INVALID_CEDULA_CHECK_DIGIT");
    const ok = await post({ name: "Con Cédula", birthDate: drBirth(5), cedula: bad });
    assert.equal(ok.status, 201);
    assert.ok(cedulaCheckDigitOk(getPatient(ok.body.id)!.cedula!));
    const dup = await post({ name: "Otra Cédula", birthDate: drBirth(6), cedula: bad });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, "CEDULA_TAKEN");
    assert.equal((await post({ name: "Foto Mala", birthDate: drBirth(5), photoBase64: Buffer.from("not an image").toString("base64") })).body.code, "UNSUPPORTED_IMAGE_TYPE");
  });

  it("guardian-only: a dependent can't be a guardian; doctors / anonymous can't use /me routes; audit is fail-closed", async () => {
    const g = await guardian();
    assert.equal((await call("/patients/me/dependents")).status, 401);
    assert.equal((await call("/patients/me/dependents", { token: doctorToken() })).status, 403);
    log.failActions.add("patient.create");
    const failed = await call("/patients/me/dependents", { token: g.token, json: { name: "No Se Crea", birthDate: drBirth(4) } });
    assert.equal(failed.status, 503);
    assert.equal(patients.filter((p) => p.isDependent).length, 0, "nothing created when the audit row can't be written");
  });

  it("edits name / adds the cédula once / photo; audited; others can't", async () => {
    const g = await guardian();
    const c = await call("/patients/me/dependents", { token: g.token, json: { name: "Nombre Viejo", birthDate: drBirth(9) } });
    const id = c.body.id;
    const ced = nextCedula();
    const u = await call(`/patients/me/dependents/${id}`, { token: g.token, method: "PATCH", json: { name: "Nombre Nuevo", cedula: ced } });
    assert.equal(u.status, 200, JSON.stringify(u.body));
    assert.equal(u.body.name, "Nombre Nuevo");
    assert.equal(getPatient(id)!.cedula, ced);
    assert.ok(log.all().some((x) => x.action === "dependent.update" && x.patientId === id));
    assert.equal((await call(`/patients/me/dependents/${id}`, { token: g.token, method: "PATCH", json: { cedula: nextCedula() } })).body.code, "CEDULA_ALREADY_SET");
    const other = await guardian("Intruso");
    assert.equal((await call(`/patients/me/dependents/${id}`, { token: other.token, method: "PATCH", json: { name: "Hackeado" } })).status, 404);
  });
});

describe("doctor", () => {
  it("creates a dependent inside a patient profile (create + lookup audited), treats it with the normal record flow; guardian sees the entry", async () => {
    const g = await guardian();
    const doc = doctorToken();
    // Needs the guardian opened first.
    const early = await call(`/patients/${g.id}/dependents`, { token: doc, json: { name: "Hijo Paciente", birthDate: drBirth(7) } });
    assert.equal(early.status, 403);
    assert.equal(early.body.code, "NOT_LOOKED_UP");
    const lk = await call("/patients/lookup", { token: doc, json: { patientId: g.id } });
    assert.equal(lk.status, 404, "history re-open needs a previous lookup");
    await log.append({ actorType: "doctor", actorId: "doc-1", patientId: g.id, action: "patient.lookup", entity: `patient:${g.id}` });
    const r = await call(`/patients/${g.id}/dependents`, { token: doc, json: { name: "Hijo Paciente", birthDate: drBirth(7) } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const depId = r.body.id;
    assert.deepEqual(log.all().filter((x) => x.patientId === depId).map((x) => `${x.actorType}:${x.action}`), ["doctor:patient.create", "doctor:patient.lookup"]);
    assert.equal(getPatient(depId)!.guardianPatientId, g.id);
    assert.equal(getPatient(depId)!.guardianDoctorId, "doc-1");

    // Normal flow: the doctor writes a note on the dependent's record.
    const add = await call(`/patients/${depId}/records`, { token: doc, json: { type: "note", title: "Control", body: "Niño sano" } });
    assert.equal(add.status, 201, JSON.stringify(add.body));
    // The guardian patient sees it.
    const rec = await call(`/patients/me/dependents/${depId}/record`, { token: g.token });
    assert.equal(rec.body.entries.length, 1);
    assert.equal(rec.body.entries[0].title, "Control");
    // The doctor sees the dependents under the guardian, and opens one from there.
    const guardianView = await call(`/patients/${g.id}/record`, { token: doc });
    assert.deepEqual(guardianView.body.patient.dependents.map((d: { id: string }) => d.id), [depId]);
    // A different doctor can open the dependent only after looking the guardian up.
    const doc2 = doctorToken("doc-2");
    assert.equal((await call("/patients/lookup", { token: doc2, json: { dependentId: depId } })).status, 404);
  });

  it("another doctor opens a dependent through its guardian (logged lookup), then reads the record", async () => {
    const g = await guardian();
    const dep = (await call("/patients/me/dependents", { token: g.token, json: { name: "Niño Visita", birthDate: drBirth(3) } })).body;
    const doc2 = doctorToken("doc-2");
    await log.append({ actorType: "doctor", actorId: "doc-2", patientId: g.id, action: "patient.lookup", entity: `patient:${g.id}` });
    const open = await call("/patients/lookup", { token: doc2, json: { dependentId: dep.id } });
    assert.equal(open.status, 200, JSON.stringify(open.body));
    assert.equal(open.body.id, dep.id);
    assert.equal(open.body.dependent.guardianKind, "patient");
    assert.equal(open.body.dependent.canMigrate, false);
    assert.ok(log.all().some((x) => x.actorId === "doc-2" && x.action === "patient.lookup" && x.patientId === dep.id));
    assert.equal((await call(`/patients/${dep.id}/record`, { token: doc2 })).status, 200);
  });

  it("no standalone dependents: POST /patients/dependents is gone, a tutor is required", async () => {
    const doc = doctorToken();
    const r = await call("/patients/dependents", { token: doc, json: { name: "Menor Sin Tutor", birthDate: drBirth(12) } });
    assert.equal(r.status, 410);
    assert.equal(r.body.code, "TUTOR_REQUIRED");
    assert.equal(patients.filter((p) => p.isDependent).length, 0);
    assert.throws(() => createDependent({ name: "X Y Z", birthDate: drBirth(5), cedula: null, guardianPatientId: null, guardianDoctorId: "doc-1" }), /TUTOR_REQUIRED/);
    assert.equal(guardianError("nope"), "GUARDIAN_NOT_FOUND");
  });

  it("the tutor must be an adult and not a dependent", async () => {
    const g = await guardian();
    const doc = doctorToken();
    assert.equal((await call("/patients/lookup", { token: doc, json: { cedula: getPatient(g.id)!.cedula } })).status, 200);
    const dep = await call(`/patients/${g.id}/dependents`, { token: doc, json: { name: "Hijo Uno", birthDate: drBirth(6) } });
    assert.equal(dep.status, 201, JSON.stringify(dep.body));
    const nested = await call(`/patients/${dep.body.id}/dependents`, { token: doc, json: { name: "Nieto", birthDate: drBirth(1) } });
    assert.equal(nested.status, 409);
    getPatient(g.id)!.birthDate = drBirth(16);
    const minor = await call(`/patients/${g.id}/dependents`, { token: doc, json: { name: "Hijo Dos", birthDate: drBirth(2) } });
    assert.equal(minor.status, 409);
    assert.equal(minor.body.code, "GUARDIAN_NOT_ADULT");
    const self = await call("/patients/me/dependents", { token: g.token, json: { name: "Hijo Tres", birthDate: drBirth(2) } });
    assert.equal(self.body.code, "GUARDIAN_NOT_ADULT");
  });

  it("legacy doctor-guardian dependent: only that doctor migrates; the claim code can't be issued while a dependent", async () => {
    const doc = doctorToken();
    const dep = createDependent({ name: "Menor Sin Tutor", birthDate: drBirth(12), cedula: null, guardianPatientId: null, guardianDoctorId: "doc-1", legacyNoGuardian: true });
    await log.append({ actorType: "doctor", actorId: "doc-1", patientId: dep.id, action: "patient.lookup", entity: `patient:${dep.id}` });
    assert.equal(dep.guardianPatientId ?? null, null);
    assert.equal(dep.guardianDoctorId, "doc-1");
    const rec = await call(`/patients/${dep.id}/record`, { token: doc });
    assert.equal(rec.body.patient.dependent.guardianKind, "doctor");
    const code = await call(`/patients/${dep.id}/recovery-code`, { token: doc, json: {} });
    assert.equal(code.status, 409);
    assert.equal(code.body.code, "DEPENDENT_NOT_MIGRATED");
    assert.equal((await call("/patients/dependents", { token: signToken({ sub: "x", role: "patient", email: "a@b.co" }), json: {} })).status, 403);
  });
});

describe("Migrar a cuenta común", () => {
  async function adultDependent(g: { id: string; token: string }) {
    const r = await call("/patients/me/dependents", { token: g.token, json: { name: "Joven Cumple", birthDate: drBirth(17, 1) } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return getPatient(r.body.id)!;
  }

  it("is refused before the 18th birthday (patient route and doctor route), button flag false", async () => {
    const g = await guardian();
    const dep = await adultDependent(g); // turns 18 tomorrow
    const ced = nextCedula();
    const early = await call(`/patients/me/dependents/${dep.id}/migrate`, { token: g.token, json: { cedula: ced, email: "joven@example.com" } });
    assert.equal(early.status, 409);
    assert.equal(early.body.code, "DEPENDENT_UNDER_18");
    assert.equal(getPatient(dep.id)!.isDependent, true);
    assert.equal(log.all().filter((x) => x.action === "dependent.migrate").length, 0);
    const list = await call("/patients/me/dependents", { token: g.token });
    assert.equal(list.body[0].canMigrate, false);

    const doc = doctorToken();
    const d2 = { body: createDependent({ name: "Menor Doctor", birthDate: drBirth(17, 1), cedula: null, guardianPatientId: null, guardianDoctorId: "doc-1", legacyNoGuardian: true }) };
    await log.append({ actorType: "doctor", actorId: "doc-1", patientId: d2.body.id, action: "patient.lookup", entity: `patient:${d2.body.id}` });
    const e2 = await call(`/patients/dependents/${d2.body.id}/migrate`, { token: doc, json: { cedula: nextCedula(), email: "m2@example.com" } });
    assert.equal(e2.status, 409);
    assert.equal(e2.body.code, "DEPENDENT_UNDER_18");
  });

  it("on the 18th birthday: explicit handoff keeps guardian access until the adult completes the claim", async () => {
    const g = await guardian();
    const dep = await adultDependent(g);
    const doc = doctorToken();
    await log.append({ actorType: "doctor", actorId: "doc-1", patientId: g.id, action: "patient.lookup", entity: `patient:${g.id}` });
    await log.append({ actorType: "doctor", actorId: "doc-1", patientId: dep.id, action: "patient.lookup", entity: `patient:${dep.id}` });
    assert.equal((await call(`/patients/${dep.id}/records`, { token: doc, json: { type: "note", title: "Antes", body: "Historial previo" } })).status, 201);

    dep.birthDate = drBirth(18); // the 18th birthday is today (DR)
    const list = await call("/patients/me/dependents", { token: g.token });
    assert.equal(list.body[0].canMigrate, true);
    const m = (json: unknown) => call(`/patients/me/dependents/${dep.id}/migrate`, { token: g.token, json });
    assert.equal((await m({ email: "joven@example.com" })).body.code, "INVALID_CEDULA");
    const ced = nextCedula();
    assert.equal((await m({ cedula: ced.slice(0, 10) + ((Number(ced[10]) + 1) % 10), email: "joven@example.com" })).body.code, "INVALID_CEDULA_CHECK_DIGIT");
    assert.equal((await m({ cedula: ced })).body.code, "INVALID_EMAIL");
    assert.equal((await m({ cedula: ced, email: "no-es-correo" })).body.code, "INVALID_EMAIL");
    assert.equal((await m({ cedula: ced, email: g.email })).body.code, "EMAIL_TAKEN");
    const taken = await guardian("Cédula Ocupada");
    assert.equal((await m({ cedula: getPatient(taken.id)!.cedula, email: "x@example.com" })).body.code, "CEDULA_TAKEN");
    assert.equal(getPatient(dep.id)!.isDependent, true, "nothing changed by the failures");

    const ok = await m({ cedula: ced, email: "Joven@Example.com" });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.match(ok.body.code, /^[A-Z0-9]{5}-[A-Z0-9]{5}$/);
    assert.equal(ok.body.email, "joven@example.com");
    const now = getPatient(dep.id)!;
    assert.equal(now.isDependent, true);
    assert.equal(now.guardianPatientId, g.id);
    assert.ok(now.dependentHandoffAt);
    assert.equal(now.cedula, ced);
    assert.equal(now.passwordHash, null, "no password until the person claims the account");
    assert.ok(log.all().some((x) => x.action === "dependent.migrate" && x.actorType === "patient" && x.patientId === dep.id));

    // Starting the handoff does not strand the adult before they have working credentials.
    assert.equal((await call("/patients/me/dependents", { token: g.token })).body.length, 1);
    assert.equal((await call(`/patients/me/dependents/${dep.id}/record`, { token: g.token })).status, 200);
    // Records kept: the doctor still reads them during the handoff.
    const rec = await call(`/patients/${dep.id}/record`, { token: doc });
    assert.equal(rec.body.entries.length, 1);
    assert.ok(rec.body.patient.dependent);
    // Existing claim flow: cédula + code → email + password → login; records are theirs.
    const claim = await call("/auth/patient/claim", { json: { acceptTerms: true, cedula: ced, code: ok.body.code, email: "joven@example.com", password: PW } });
    assert.equal(claim.status, 201, JSON.stringify(claim.body));
    assert.equal(claim.body.patient.id, dep.id);
    assert.equal(now.isDependent, false); assert.equal(now.guardianPatientId, null); assert.equal(now.guardianDoctorId, null);
    assert.equal(now.dependentHandoffAt, null);
    assert.equal((await call("/patients/me/dependents", { token: g.token })).body.length, 0);
    assert.equal((await call(`/patients/me/dependents/${dep.id}/record`, { token: g.token })).status, 404);
    const mine = await call("/patients/me/record", { token: claim.body.token });
    assert.equal(mine.body.entries.length, 1);
    // Can't be migrated twice.
    assert.equal((await m({ cedula: ced, email: "joven@example.com" })).status, 404);
  });

  it("before migration the dependent can't claim, even with a code; audit is fail-closed", async () => {
    const g = await guardian();
    const dep = await adultDependent(g);
    dep.birthDate = drBirth(19);
    dep.cedula = nextCedula();
    const claim = await call("/auth/patient/claim", { json: { acceptTerms: true, cedula: dep.cedula, code: "ABCDE-23456", email: "x@example.com", password: PW } });
    assert.equal(claim.status, 400);
    log.failActions.add("dependent.migrate");
    const failed = await call(`/patients/me/dependents/${dep.id}/migrate`, { token: g.token, json: { cedula: dep.cedula, email: "z@example.com" } });
    assert.equal(failed.status, 503);
    assert.equal(getPatient(dep.id)!.isDependent, true);
  });

  it("the creating doctor migrates a doctor-guardian dependent (18+); other doctors can't", async () => {
    const doc = doctorToken();
    const dep = createDependent({ name: "Joven Doctor", birthDate: drBirth(17, 1), cedula: null, guardianPatientId: null, guardianDoctorId: "doc-1", legacyNoGuardian: true });
    await log.append({ actorType: "doctor", actorId: "doc-1", patientId: dep.id, action: "patient.lookup", entity: `patient:${dep.id}` });
    dep.birthDate = drBirth(18);
    const ced = nextCedula();
    const view = await call(`/patients/${dep.id}/record`, { token: doc });
    assert.equal(view.body.patient.dependent.canMigrate, true);
    assert.equal((await call(`/patients/dependents/${dep.id}/migrate`, { token: doctorToken("doc-2"), json: { cedula: ced, email: "d@example.com" } })).status, 404);
    const ok = await call(`/patients/dependents/${dep.id}/migrate`, { token: doc, json: { cedula: ced, email: "d@example.com" } });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal(getPatient(dep.id)!.isDependent, true);
    assert.ok(getPatient(dep.id)!.dependentHandoffAt);
    const claimed = await call("/auth/patient/claim", { json: { acceptTerms: true, cedula: ced, code: ok.body.code, email: "d@example.com", password: PW } });
    assert.equal(claimed.status, 201);
    assert.equal(getPatient(dep.id)!.isDependent, false);
    assert.ok(log.all().some((x) => x.action === "dependent.migrate" && x.actorType === "doctor"));
  });
});

describe("admin Usuarios", () => {
  it("flags dependents, counts them, filters by dependent / regular", async () => {
    const admin = signToken({ sub: "admin", role: "admin", email: "admin" });
    const g = await guardian();
    const dep = (await call("/patients/me/dependents", { token: g.token, json: { name: "Dependiente Admin", birthDate: drBirth(6) } })).body;
    const list = await call("/admin/users?q=Dependiente Admin", { token: admin });
    assert.equal(list.body.items.length, 1);
    assert.equal(list.body.items[0].dependent, true);
    assert.equal(list.body.items[0].claimed, false);
    assert.equal(list.body.items[0].cedulaMasked, null);
    const counts = await call("/admin/users/counts", { token: admin });
    assert.ok(counts.body.dependents >= 1);
    assert.equal((await call("/admin/users?dependent=dependent", { token: admin })).body.items.every((x: { dependent: boolean }) => x.dependent), true);
    assert.equal((await call("/admin/users?dependent=regular&q=Dependiente Admin", { token: admin })).body.total, 0);
    const detail = await call(`/admin/users/patient/${dep.id}`, { token: admin });
    assert.equal(detail.body.guardianName, "Madre Tutora");
    assert.equal(detail.body.cedula, null);
    assert.equal((await call(`/admin/users/patient/${dep.id}/password-reset`, { token: admin, json: {} })).body.code, "NOT_CLAIMED");
  });
});
