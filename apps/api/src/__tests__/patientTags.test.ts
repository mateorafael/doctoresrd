/**
 * Patient header tags (allergies, continuous medications, conditions):
 *  - only doctors (verified + paying, after a logged cédula lookup) add / remove;
 *  - every change is logged (patient.tag_add / patient.tag_remove) fail-closed and
 *    kept in a visible change history (who, what, when) in the record;
 *  - patients, pharmacies and labs see the tags + history read-only;
 *  - PATCH /bio no longer edits the lists (blood type only).
 */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { normalizePatientTag, sameTag } from "@doctoresrd/shared";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { DEMO_LAB_EMAIL, DEMO_PATIENT_CEDULA, DEMO_PATIENT_EMAIL, DEMO_PHARMACY_EMAIL, resetAccountsForTests } from "../data/accountStore";
import { MemoryAccessLogRepository, resetAccessLogForTests } from "../data/accessLog";
import { resetRecordStoreForTests } from "../data/recordStore";
import { MemoryPatientTagHistoryRepository, resetPatientTagHistoryForTests } from "../data/patientTagHistory";
import { getDoctor } from "../data/fake";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { resetLoginFailEventsForTests } from "../routes/auth";

const DEMO_PASSWORD = "password123";
type Res = { status: number; body: any };

let server: Server;
let base = "";
let accessLog: MemoryAccessLogRepository;
let history: MemoryPatientTagHistoryRepository;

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

async function login(kind: "patient" | "pharmacy" | "laboratory", email: string): Promise<string> {
  const r = await call(`/auth/${kind}/login`, { json: { email, password: DEMO_PASSWORD } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.token;
}

async function lookup(token: string): Promise<string> {
  const r = await call("/patients/lookup", { token, json: { cedula: DEMO_PATIENT_CEDULA } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.id;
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
  resetAllRateLimitsForTests();
  resetLoginFailEventsForTests();
  resetAccountsForTests();
  accessLog = resetAccessLogForTests() as MemoryAccessLogRepository;
  resetRecordStoreForTests();
  history = resetPatientTagHistoryForTests() as MemoryPatientTagHistoryRepository;
});

describe("tag helpers", () => {
  it("normalizes and compares case-insensitively", () => {
    assert.equal(normalizePatientTag("  Sulfas   y derivados "), "Sulfas y derivados");
    assert.equal(normalizePatientTag(""), null);
    assert.equal(normalizePatientTag("x".repeat(81)), null);
    assert.ok(sameTag("Penicilina", " penicilina"));
    assert.ok(!sameTag("Penicilina", "Penicilinas"));
  });
});

describe("doctor adds / removes header tags", () => {
  it("add + remove: patient updated, logged, history shows who / what / when (newest first)", async () => {
    const doc = doctorToken();
    const id = await lookup(doc);
    let r = await call(`/patients/${id}/tags`, { token: doc, json: { category: "allergy", tag: "  Sulfas " } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.ok(r.body.patient.allergies.includes("Sulfas"));
    assert.equal(r.body.change.action, "add");
    assert.equal(r.body.change.doctorId, "doc-1");
    assert.equal(r.body.change.doctorName, getDoctor("doc-1")!.name);

    r = await call(`/patients/${id}/tags`, { token: doc, json: { category: "medication", tag: "Losartán 50 mg" } });
    assert.equal(r.status, 201);
    r = await call(`/patients/${id}/tags/remove`, { token: doc, json: { category: "allergy", tag: "sulfas" } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(!r.body.patient.allergies.includes("Sulfas"));
    assert.equal(r.body.change.tag, "Sulfas", "the stored spelling is recorded");
    assert.ok(r.body.patient.continuousMedications.includes("Losartán 50 mg"));
    assert.ok(r.body.patient.bioUpdatedByName);

    const actions = accessLog.all().filter((x) => x.action.startsWith("patient.tag_")).map((x) => `${x.actorType}:${x.actorId}:${x.action}:${x.patientId === id}`);
    assert.deepEqual(actions, ["doctor:doc-1:patient.tag_add:true", "doctor:doc-1:patient.tag_add:true", "doctor:doc-1:patient.tag_remove:true"]);

    const rec = await call(`/patients/${id}/record`, { token: doc });
    assert.equal(rec.status, 200);
    assert.equal(rec.body.canEditTags, true);
    assert.deepEqual(
      rec.body.tagHistory.map((c: any) => `${c.action}:${c.category}:${c.tag}`),
      ["remove:allergy:Sulfas", "add:medication:Losartán 50 mg", "add:allergy:Sulfas"]
    );
    assert.ok(rec.body.tagHistory.every((c: any) => c.doctorName && c.createdAt));
  });

  it("validation: category, empty / long tag, duplicate (409), missing (404); nothing logged", async () => {
    const doc = doctorToken();
    const id = await lookup(doc);
    const before = accessLog.all().length;
    assert.equal((await call(`/patients/${id}/tags`, { token: doc, json: { category: "blood", tag: "x" } })).body.code, "INVALID_TAG_CATEGORY");
    assert.equal((await call(`/patients/${id}/tags`, { token: doc, json: { category: "allergy", tag: "   " } })).body.code, "INVALID_TAG");
    assert.equal((await call(`/patients/${id}/tags`, { token: doc, json: { category: "allergy", tag: "x".repeat(81) } })).body.code, "INVALID_TAG");
    // The demo patient already has Penicilina.
    const dup = await call(`/patients/${id}/tags`, { token: doc, json: { category: "allergy", tag: "PENICILINA" } });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, "TAG_EXISTS");
    const missing = await call(`/patients/${id}/tags/remove`, { token: doc, json: { category: "condition", tag: "Asma" } });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.code, "TAG_NOT_FOUND");
    assert.equal(accessLog.all().length, before);
    assert.equal((await history.forPatient(id, 10)).length, 0);
  });

  it("fail closed: if the log / history can't be written, 503 and the tags don't change", async () => {
    const doc = doctorToken();
    const id = await lookup(doc);
    history.failNext = true;
    const r = await call(`/patients/${id}/tags`, { token: doc, json: { category: "condition", tag: "Asma" } });
    assert.equal(r.status, 503);
    const rec = await call(`/patients/${id}/record`, { token: doc });
    assert.ok(!rec.body.patient.medicalConditions.includes("Asma"));
    assert.equal(rec.body.tagHistory.length, 0);
    assert.equal(accessLog.all().filter((x) => x.action === "patient.tag_add").length, 0);
  });

  it("a doctor needs a logged lookup, a current verification and a plan", async () => {
    const doc = doctorToken();
    // Patient id known (via a pharmacy's lookup) but never looked up by this doctor.
    const id = await lookup(await login("pharmacy", DEMO_PHARMACY_EMAIL));
    let r = await call(`/patients/${id}/tags`, { token: doc, json: { category: "allergy", tag: "Látex" } });
    assert.equal(r.status, 403, "not looked up by doc-1");
    assert.equal(r.body.code, "LOOKUP_REQUIRED");
    await lookup(doc);
    const d = getDoctor("doc-1")!;
    const prev = d.verificationStatus;
    d.verificationStatus = "pending";
    try {
      r = await call(`/patients/${id}/tags`, { token: doc, json: { category: "allergy", tag: "Látex" } });
      assert.equal(r.status, 403);
      assert.equal(r.body.code, "VERIFICATION_REQUIRED");
    } finally {
      d.verificationStatus = prev;
    }
    assert.equal(accessLog.all().filter((x) => x.action === "patient.tag_add").length, 0);
  });
});

describe("read-only for everyone else", () => {
  it("patient, pharmacy and lab can't add / remove (403) but see the tags and the history", async () => {
    const doc = doctorToken();
    const id = await lookup(doc);
    await call(`/patients/${id}/tags`, { token: doc, json: { category: "condition", tag: "Asma" } });

    const pharm = await login("pharmacy", DEMO_PHARMACY_EMAIL);
    const lab = await login("laboratory", DEMO_LAB_EMAIL);
    const pat = await login("patient", DEMO_PATIENT_EMAIL);
    await lookup(pharm);
    await lookup(lab);
    for (const token of [pharm, lab, pat]) {
      for (const path of [`/patients/${id}/tags`, `/patients/${id}/tags/remove`]) {
        const r = await call(path, { token, json: { category: "condition", tag: "Asma" } });
        assert.equal(r.status, 403, `${path} ${JSON.stringify(r.body)}`);
      }
    }
    for (const [token, path] of [[pharm, `/patients/${id}/record`], [lab, `/patients/${id}/record`], [pat, "/patients/me/record"]] as const) {
      const rec = await call(path, { token });
      assert.equal(rec.status, 200);
      assert.equal(rec.body.canEditTags, false);
      assert.ok(rec.body.patient.medicalConditions.includes("Asma"));
      assert.deepEqual(rec.body.tagHistory.map((c: any) => `${c.action}:${c.tag}`), ["add:Asma"]);
    }
    assert.equal(accessLog.all().filter((x) => x.action.startsWith("patient.tag_")).length, 1);
  });

  it("PATCH /bio only changes the blood type now (lists → USE_TAG_ENDPOINTS)", async () => {
    const doc = doctorToken();
    const id = await lookup(doc);
    let r = await call(`/patients/${id}/bio`, { method: "PATCH", token: doc, json: { allergies: ["Látex"] } });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "USE_TAG_ENDPOINTS");
    r = await call(`/patients/${id}/bio`, { method: "PATCH", token: doc, json: { bloodType: "O+" } });
    assert.equal(r.status, 200);
    assert.equal(r.body.bloodType, "O+");
  });
});
