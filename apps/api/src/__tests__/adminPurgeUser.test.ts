/** Admin "Eliminar usuario completamente": every user type, cross-references, audit, safety. */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { cedulaCheckDigitOk } from "@doctoresrd/shared";
import type { Booking } from "@doctoresrd/shared";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { registerDoctorUser, doctorCredentials } from "../data/authStore";
import { createDependent, facilities, patients, registerFacility, registerPatient } from "../data/accountStore";
import { MemoryAccessLogRepository, resetAccessLogForTests } from "../data/accessLog";
import { MemoryRecordRepository, resetRecordStoreForTests, type NewEntryInput } from "../data/recordStore";
import { bookings, doctors, reviews } from "../data/fake";
import { resetAllRateLimitsForTests } from "../services/rateLimit";

const admin = signToken({ sub: "admin", role: "admin", email: "admin" });
let server: Server;
let base = "";
let log: MemoryAccessLogRepository;
let records: MemoryRecordRepository;
let n = 0;

async function call(path: string, init: { method?: string; token?: string | null; json?: unknown } = {}) {
  const token = init.token === undefined ? admin : init.token;
  const res = await fetch(`${base}${path}`, {
    method: init.method ?? (init.json !== undefined ? "POST" : "GET"),
    headers: { ...(init.json !== undefined ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, text };
}
const del = (type: string, id: string, json: unknown, token?: string | null) => call(`/admin/users/${type}/${id}`, { method: "DELETE", json, token });

function validCedula(seed: number): string {
  const b = String(900000000 + seed).padStart(10, "0");
  for (let d = 0; d < 10; d++) if (cedulaCheckDigitOk(b + d)) return b + d;
  throw new Error("unreachable");
}
async function mkPatient(name = `Paciente Purga ${++n}`) {
  return registerPatient({ email: `purge-${Date.now()}-${n}@example.com`, cedula: validCedula(5000 + n + (Date.now() % 100000)), password: "Clave-segura-2026", name, phone: "809-555-0100", birthDate: "1990-05-17" });
}
async function mkFacility(kind: "pharmacy" | "laboratory") {
  return registerFacility({ kind, email: `purge-fac-${Date.now()}-${++n}@example.com`, password: "Clave-segura-2026", name: `${kind} Purga ${n}`, address: "Calle 1", city: "Santo Domingo", phone: "809-222-3344", rnc: "131098765", registroMercantil: null, licenseNumber: "HAB-1" });
}
function entry(over: Partial<NewEntryInput> & Pick<NewEntryInput, "id" | "patientId">): NewEntryInput {
  return { type: "note", title: "t", body: "b", occurredAt: "2026-09-01T00:00:00.000Z", authorType: "doctor", authorId: "doc-1", signedByName: "Dr X", signedByCredential: null, institution: null, data: { kind: "basic" }, amendsEntryId: null, ...over };
}
function addBooking(doctorId: string, patientId: string | undefined, status: Booking["status"], email = "x@example.com"): Booking {
  const b: Booking = {
    id: `book-purge-${Date.now()}-${++n}`, doctorId, locationId: "loc-x", slotId: `slot-purge-${n}`, patientName: "P", cedula: "00112345678", phone: "8095550000", email, status,
    start: new Date(Date.now() + 86_400_000).toISOString(), end: new Date(Date.now() + 88_200_000).toISOString(), createdAt: new Date().toISOString(),
    ...(patientId ? { patientId } : {}),
  };
  bookings.push(b);
  return b;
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
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
beforeEach(() => {
  log = resetAccessLogForTests() as MemoryAccessLogRepository;
  records = resetRecordStoreForTests() as MemoryRecordRepository;
  resetAllRateLimitsForTests();
});

describe("admin purge: access + confirmation", () => {
  it("401 / 403 for non-admins; wrong or missing confirmation deletes nothing", async () => {
    const p = await mkPatient("Confirma Nombre");
    assert.equal((await del("patient", p.id, { confirm: "Confirma Nombre" }, null)).status, 401);
    const tok = signToken({ sub: p.id, role: "patient", email: p.email! });
    assert.equal((await del("patient", p.id, { confirm: "Confirma Nombre" }, tok)).status, 403);
    for (const confirm of [undefined, "", "otro nombre", "   "]) {
      const r = await del("patient", p.id, { confirm });
      assert.equal(r.status, 400);
      assert.equal(r.body.code, "CONFIRMATION_MISMATCH");
    }
    assert.ok(patients.some((x) => x.id === p.id));
    assert.equal((await del("patient", "nope", { confirm: "x" })).status, 404);
    assert.equal((await del("bogus", p.id, { confirm: "x" })).status, 404);
    // name (any case/spacing), cédula (formatted or digits) and email all confirm
    const r = await del("patient", p.id, { confirm: "  confirma   NOMBRE " });
    assert.equal(r.status, 200);
  });

  it("accepts the cédula and the email as confirmation", async () => {
    const a = await mkPatient();
    assert.equal((await del("patient", a.id, { confirm: a.cedula! })).status, 200);
    const b = await mkPatient();
    assert.equal((await del("patient", b.id, { confirm: b.email!.toUpperCase() })).status, 200);
  });
});

describe("admin purge: patient", () => {
  it("removes profile, records (any author) + attachments, bookings of any status, reviews, tags, alerts; audit first and kept", async () => {
    const p = await mkPatient("Paciente Total");
    const keep = await mkPatient("Paciente Que Queda");
    records.insert(entry({ id: "rec-p1", patientId: p.id }), [{ fileName: "a.pdf", mimeType: "application/pdf", data: Buffer.from("x") }]);
    records.insert(entry({ id: "rec-p2", patientId: p.id, amendsEntryId: "rec-p1" }));
    records.insert(entry({ id: "rec-keep", patientId: keep.id }));
    const confirmed = addBooking("doc-1", p.id, "confirmed");
    const pending = addBooking("doc-2", p.id, "pending");
    const other = addBooking("doc-1", keep.id, "confirmed", "otra@example.com");
    reviews.push({ id: "rev-purge-1", doctorId: "doc-1", comment: "ok", patientDisplayName: "P", patientId: p.id, createdAt: new Date().toISOString(), status: "approved" });
    await log.append({ actorType: "doctor", actorId: "doc-1", patientId: p.id, action: "record.view", entity: "x" });
    await log.append({ actorType: "doctor", actorId: "doc-1", patientId: keep.id, action: "record.view", entity: "x" });
    await log.append({ actorType: "admin", actorId: "admin", patientId: null, action: "admin.user_edit", entity: `user:patient:${p.id} email: a@b.co → c@d.co` });

    const r = await del("patient", p.id, { confirm: "Paciente Total" });
    assert.equal(r.status, 200);
    assert.equal(r.body.counts.entries, 2);
    assert.equal(r.body.counts.attachments, 1);
    assert.ok(!patients.some((x) => x.id === p.id));
    assert.ok(patients.some((x) => x.id === keep.id));
    assert.equal((await records.listForPatient(p.id, "all")).length, 0);
    assert.equal((await records.listForPatient(keep.id, "all")).length, 1);
    assert.ok(!bookings.some((b) => b.id === confirmed.id || b.id === pending.id));
    assert.ok(bookings.some((b) => b.id === other.id));
    assert.ok(!reviews.some((x) => x.id === "rev-purge-1"));
    assert.equal(log.all().filter((x) => x.patientId === p.id).length, 0);
    assert.equal(log.all().filter((x) => x.patientId === keep.id).length, 1);
    assert.equal((await call(`/admin/users/patient/${p.id}`)).status, 404);

    // audit rows: start BEFORE done, both kept, no personal data
    const rows = log.all().filter((x) => x.action === "admin.user_delete");
    assert.equal(rows.length, 2);
    assert.match(rows[0]!.entity!, /DELETE start/);
    assert.match(rows[1]!.entity!, /DELETE done/);
    for (const row of rows) {
      assert.equal(row.patientId, null);
      assert.ok(row.entity!.includes(p.id));
      assert.ok(!row.entity!.includes("Paciente Total"));
      assert.ok(!row.entity!.includes(p.email!));
      assert.ok(!row.entity!.includes(p.cedula!));
    }
    // earlier admin edit row about the account: values redacted
    const edit = log.all().find((x) => x.action === "admin.user_edit")!;
    assert.ok(!edit.entity!.includes("a@b.co"));
  });

  it("a deleted patient's token stops working and login fails", async () => {
    const p = await mkPatient("Token Muere");
    const tok = signToken({ sub: p.id, role: "patient", email: p.email! });
    assert.equal((await call("/patients/me", { token: tok })).status, 200);
    assert.equal((await del("patient", p.id, { confirm: "Token Muere" })).status, 200);
    assert.ok([401, 403, 404].includes((await call("/patients/me", { token: tok })).status));
  });

  it("guardian with dependents: blocked listing them, unless deleteDependents", async () => {
    const g = await mkPatient("Tutora Total");
    const d1 = createDependent({ name: "Hijo Uno", birthDate: "2018-01-01", cedula: null, guardianPatientId: g.id, guardianDoctorId: null });
    const d2 = createDependent({ name: "Hijo Dos", birthDate: "2019-01-01", cedula: null, guardianPatientId: g.id, guardianDoctorId: null });
    records.insert(entry({ id: "rec-d1", patientId: d1.id }));
    const blocked = await del("patient", g.id, { confirm: "Tutora Total" });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, "HAS_DEPENDENTS");
    assert.deepEqual(blocked.body.dependents.map((x: { id: string }) => x.id).sort(), [d1.id, d2.id].sort());
    assert.ok(patients.some((x) => x.id === g.id));
    const prev = await call(`/admin/users/patient/${g.id}/purge-preview`);
    assert.equal(prev.status, 200);
    assert.equal(prev.body.dependents.length, 2);
    const ok = await del("patient", g.id, { confirm: "Tutora Total", deleteDependents: true });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.counts.patients, 3);
    for (const id of [g.id, d1.id, d2.id]) assert.ok(!patients.some((x) => x.id === id));
    assert.equal((await records.listForPatient(d1.id, "all")).length, 0);
  });

  it("deleting a dependent alone leaves the guardian untouched", async () => {
    const g = await mkPatient("Tutor Se Queda");
    const d = createDependent({ name: "Hijo Solo", birthDate: "2018-01-01", cedula: null, guardianPatientId: g.id, guardianDoctorId: null });
    assert.equal((await del("patient", d.id, { confirm: "Hijo Solo" })).status, 200);
    assert.ok(patients.some((x) => x.id === g.id));
  });
});

describe("admin purge: doctor", () => {
  it("overrides HAS_BOOKINGS, removes authored entries inside other patients' records, reviews, credentials; unlinks patients", async () => {
    const d = await registerDoctorUser({ email: `purge-doc-${Date.now()}@example.com`, password: "Clave-segura-2026", name: "Dr. Purga Total" });
    const p = await mkPatient("Paciente De Doctor");
    records.insert(entry({ id: "rec-by-doc", patientId: p.id, authorId: d.id, signedByName: "Dr. Purga Total" }));
    records.insert(entry({ id: "rec-amend-by-other", patientId: p.id, authorId: "doc-1", amendsEntryId: "rec-by-doc" }));
    records.insert(entry({ id: "rec-by-other", patientId: p.id, authorId: "doc-1" }));
    const bk = addBooking(d.id, p.id, "confirmed");
    reviews.push({ id: "rev-doc-purge", doctorId: d.id, comment: "ok", patientDisplayName: "P", createdAt: new Date().toISOString(), status: "approved" });
    const dep = createDependent({ name: "Dep Del Doctor", birthDate: "2018-01-01", cedula: null, guardianPatientId: null, guardianDoctorId: d.id, legacyNoGuardian: true });
    const dtok = signToken({ sub: d.id, role: "doctor", email: "x@y.co" });
    assert.equal((await call("/doctors/me", { token: dtok })).status, 200);
    const r = await del("doctor", d.id, { confirm: "Dr. Purga Total" });
    assert.equal(r.status, 200);
    assert.ok(!doctors.some((x) => x.id === d.id));
    assert.ok(!doctorCredentials.some((c) => c.doctorId === d.id));
    assert.ok(!bookings.some((b) => b.id === bk.id));
    assert.ok(!reviews.some((x) => x.id === "rev-doc-purge"));
    const left = (await records.listForPatient(p.id, "all")).map((e) => e.id).sort();
    assert.deepEqual(left, ["rec-amend-by-other", "rec-by-other"]);
    assert.equal((await records.get("rec-amend-by-other"))!.amendsEntryId, null);
    // patients stay, unlinked
    assert.ok(patients.some((x) => x.id === p.id));
    assert.equal(patients.find((x) => x.id === dep.id)!.guardianDoctorId, null);
    assert.equal((await call("/doctors/me", { token: dtok })).status === 200, false);
  });

  it("can delete a doctor with only cancelled bookings and with none", async () => {
    const d = await registerDoctorUser({ email: `purge-doc2-${Date.now()}@example.com`, password: "Clave-segura-2026", name: "Dr. Sin Citas" });
    addBooking(d.id, undefined, "cancelled");
    assert.equal((await del("doctor", d.id, { confirm: "Dr. Sin Citas" })).status, 200);
  });
});

describe("admin purge: pharmacy / laboratory", () => {
  it("anonymizes fulfilment markers instead of breaking history; removes the facility and its alerts", async () => {
    const f = await mkFacility("pharmacy");
    const p = await mkPatient();
    records.insert(entry({ id: "rx-1", patientId: p.id, type: "prescription" }));
    await records.fulfill("rx-1", { facilityId: f.id, name: f.name, at: new Date().toISOString() }, { actorType: "pharmacy", actorId: f.id, patientId: p.id, action: "prescription.fulfill", entity: "rx-1" });
    const r = await del("pharmacy", f.id, { confirm: f.name });
    assert.equal(r.status, 200);
    assert.equal(r.body.counts.anonymizedFulfilments, 1);
    assert.ok(!facilities.some((x) => x.id === f.id));
    const e = (await records.get("rx-1"))!;
    assert.ok(e.fulfilledAt);
    assert.equal(e.fulfilledByFacilityId, null);
    assert.equal(e.fulfilledByName, "Farmacia eliminada");
  });

  it("laboratory: authored results go, fulfilment of lab orders is anonymized", async () => {
    const f = await mkFacility("laboratory");
    const p = await mkPatient();
    records.insert(entry({ id: "lab-order-1", patientId: p.id, type: "lab_order" }));
    await records.fulfill("lab-order-1", { facilityId: f.id, name: f.name, at: new Date().toISOString() }, { actorType: "laboratory", actorId: f.id, patientId: p.id, action: "lab_order.fulfill", entity: "x" });
    records.insert(entry({ id: "lab-res-1", patientId: p.id, type: "lab_result", authorType: "laboratory", authorId: f.id }));
    const r = await del("laboratory", f.id, { confirm: f.email });
    assert.equal(r.status, 200);
    assert.equal((await records.get("lab-res-1")), null);
    assert.equal((await records.get("lab-order-1"))!.fulfilledByName, "Laboratorio eliminado");
  });
});
