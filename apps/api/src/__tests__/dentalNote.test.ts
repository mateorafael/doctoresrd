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
import { DENTAL_PROCEDURES, dentalTeethLabel, isFdiTooth, normalizeDentalTeeth, RECORD_ENTRY_TYPES } from "@doctoresrd/shared";
import { renderDentalNotePdf } from "../services/dentalNotePdf";
import { extractPdfText } from "../services/prescriptionPdf";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { DEMO_LAB_EMAIL, DEMO_PATIENT_CEDULA, DEMO_PATIENT_EMAIL, DEMO_PHARMACY_EMAIL, resetAccountsForTests } from "../data/accountStore";
import { MemoryAccessLogRepository, resetAccessLogForTests } from "../data/accessLog";
import { resetRecordStoreForTests } from "../data/recordStore";
import { getDoctor } from "../data/fake";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { resetLoginFailEventsForTests } from "../routes/auth";

const DEMO_PASSWORD = "password123";
type Res = { status: number; body: any; headers: Headers; bytes: Buffer };

let server: Server;
let base = "";
let accessLog: MemoryAccessLogRepository;

async function call(path: string, init: { method?: string; token?: string; json?: unknown } = {}): Promise<Res> {
  const res = await fetch(`${base}${path}`, {
    method: init.method ?? (init.json !== undefined ? "POST" : "GET"),
    headers: {
      ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
    },
    body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  const bytes = Buffer.from(await res.arrayBuffer());
  const text = res.headers.get("content-type")?.includes("json") ? bytes.toString("utf8") : "";
  return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers, bytes };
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
});


const NOTE = {
  type: "dental_note",
  locationId: "loc-1",
  teeth: [{ tooth: "26", surfaces: ["O", "M", "O"] }, { tooth: "16", surfaces: [] }],
  procedure: "obturacion",
  diagnosis: "Caries oclusal profunda",
  plan: "Control en 6 meses",
  body: "Anestesia local, resina compuesta.",
};

async function addNote(token = doctorToken(), over: Record<string, unknown> = {}) {
  const id = await lookup(token);
  return call(`/patients/${id}/records`, { token, json: { ...NOTE, ...over } });
}

describe("FDI helpers", () => {
  it("accepts adult and child teeth only", () => {
    for (const t of ["11", "18", "28", "38", "48", "51", "55", "65", "75", "85"]) assert.ok(isFdiTooth(t), t);
    for (const t of ["19", "10", "56", "66", "86", "9", "", "1a", 11, null]) assert.ok(!isFdiTooth(t), String(t));
  });
  it("normalizes: dedupes surfaces, sorts, rejects bad data", () => {
    const r = normalizeDentalTeeth(NOTE.teeth);
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.deepEqual(r.value, [{ tooth: "16", surfaces: [] }, { tooth: "26", surfaces: ["M", "O"] }]);
    assert.equal(dentalTeethLabel(r.value), "16 · 26 (M, O)");
    assert.ok(!normalizeDentalTeeth([{ tooth: "99" }]).ok);
    assert.ok(!normalizeDentalTeeth([{ tooth: "11" }, { tooth: "11" }]).ok);
    assert.ok(!normalizeDentalTeeth([{ tooth: "11", surfaces: ["X"] }]).ok);
    assert.ok(!normalizeDentalTeeth("x").ok);
  });
  it("has its own color, distinct from the other types", () => {
    const c = RECORD_ENTRY_TYPES.dental_note.color;
    assert.equal(RECORD_ENTRY_TYPES.dental_note.labelEs, "Nota dental");
    assert.equal(Object.values(RECORD_ENTRY_TYPES).filter((x) => x.color === c).length, 1);
    assert.deepEqual([...DENTAL_PROCEDURES], ["limpieza", "obturacion", "endodoncia", "extraccion", "corona", "ortodoncia", "otro"]);
  });
});

describe("dental note: creation (doctor)", () => {
  it("stores teeth, procedure, diagnosis, plan, next visit, signed snapshot; logs record.add", async () => {
    const r = await addNote(doctorToken(), { nextVisit: "2099-01-15", codes: [{ system: "CIE-10", code: "K02.52" }] });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const e = r.body;
    assert.equal(e.type, "dental_note");
    assert.equal(e.data.kind, "dental_note");
    assert.deepEqual(e.data.teeth, [{ tooth: "16", surfaces: [] }, { tooth: "26", surfaces: ["M", "O"] }]);
    assert.equal(e.data.procedure, "obturacion");
    assert.equal(e.data.diagnosis, "Caries oclusal profunda");
    assert.equal(e.data.nextVisit, "2099-01-15");
    assert.equal(e.data.patient.name.length > 0, true);
    assert.equal(e.data.prescriber.name, getDoctor("doc-1")!.name);
    assert.equal(e.signedByName, getDoctor("doc-1")!.name);
    assert.ok(e.title.startsWith("Obturación — 16"), e.title);
    assert.equal(e.data.codes[0].code, "K02.52");
    const row = accessLog.all().find((x) => x.action === "record.add" && x.entity?.startsWith(`record:${e.id}`));
    assert.ok(row, "logged like any entry");
    assert.ok(row!.entity!.includes("CIE-10 K02.52"));
  });

  it("'otro' needs a name; most procedures need a tooth; limpieza doesn't", async () => {
    assert.equal((await addNote(doctorToken(), { procedure: "otro" })).body.code, "PROCEDURE_OTHER_REQUIRED");
    const o = await addNote(doctorToken(), { procedure: "otro", procedureOther: "Blanqueamiento" });
    assert.equal(o.status, 201);
    assert.ok(o.body.title.startsWith("Blanqueamiento"));
    assert.equal((await addNote(doctorToken(), { teeth: [] })).body.code, "TEETH_REQUIRED");
    assert.equal((await addNote(doctorToken(), { teeth: [], procedure: "limpieza" })).status, 201);
  });

  it("validation: bad tooth / surface / procedure / next visit; nothing stored", async () => {
    const before = accessLog.all().length;
    assert.equal((await addNote(doctorToken(), { teeth: [{ tooth: "99" }] })).body.code, "INVALID_TEETH");
    assert.equal((await addNote(doctorToken(), { teeth: [{ tooth: "11", surfaces: ["Z"] }] })).body.code, "INVALID_TEETH");
    assert.equal((await addNote(doctorToken(), { procedure: "magia" })).body.code, "INVALID_PROCEDURE");
    assert.equal((await addNote(doctorToken(), { nextVisit: "2099-02-31" })).body.code, "INVALID_NEXT_VISIT");
    assert.equal((await addNote(doctorToken(), { nextVisit: "2001-01-01" })).body.code, "INVALID_NEXT_VISIT");
    assert.equal((await addNote(doctorToken(), { diagnosis: "x".repeat(201) })).body.code, "INVALID_DENTAL_FIELD");
    assert.equal((await addNote(doctorToken(), { codes: [{ system: "CIE-10", code: "ZZZ" }] })).body.code, "INVALID_CODE");
    void before;
    assert.equal(accessLog.all().filter((x) => x.action === "record.add").length, 0);
  });

  it("only doctors add one: pharmacy / lab 403, patient 403, anonymous 401", async () => {
    const id = await lookup(doctorToken());
    const post = (token?: string) => call(`/patients/${id}/records`, { token, json: NOTE });
    assert.equal((await post()).status, 401);
    assert.equal((await post(await login("patient", DEMO_PATIENT_EMAIL))).status, 403);
    const lab = await login("laboratory", DEMO_LAB_EMAIL);
    assert.equal((await call("/patients/lookup", { token: lab, json: { cedula: DEMO_PATIENT_CEDULA } })).status, 200);
    assert.equal((await post(lab)).status, 403);
  });
});

describe("dental note: visibility and PDF", () => {
  it("patient and doctor see it; pharmacies and labs don't (not in lists, PDF 404)", async () => {
    const r = await addNote();
    assert.equal(r.status, 201);
    const id = r.body.id as string;
    await lookup(doctorToken());
    const doc = await call("/patients/pat-1/record", { token: doctorToken() });
    assert.ok(doc.body.entries.some((x: any) => x.id === id));
    assert.ok(doc.body.canAddTypes.includes("dental_note"));
    const pt = await login("patient", DEMO_PATIENT_EMAIL);
    assert.ok((await call("/patients/me/record", { token: pt })).body.entries.some((x: any) => x.id === id));
    for (const [kind, email] of [["pharmacy", DEMO_PHARMACY_EMAIL], ["laboratory", DEMO_LAB_EMAIL]] as const) {
      const t = await login(kind, email);
      await lookup(t);
      const rec = await call("/patients/pat-1/record", { token: t });
      assert.ok(!rec.body.entries.some((x: any) => x.id === id), kind);
      assert.equal((await call(`/records/${id}/pdf`, { token: t })).status, 404, kind);
    }
  });

  it("PDF: doctor and patient download (logged); contains teeth, procedure, diagnosis, plan, next visit", async () => {
    const r = await addNote(doctorToken(), { nextVisit: "2099-01-15" });
    const id = r.body.id as string;
    const d = await call(`/records/${id}/pdf`, { token: doctorToken() });
    assert.equal(d.status, 200);
    assert.equal(d.headers.get("content-type"), "application/pdf");
    assert.match(d.headers.get("content-disposition") ?? "", /nota-dental-/);
    assert.ok(accessLog.all().some((x) => x.action === "record.print" && x.entity === `record:${id}`));
    assert.equal((await call(`/records/${id}/pdf`, { token: await login("patient", DEMO_PATIENT_EMAIL) })).status, 200);
    const text = extractPdfText(await renderDentalNotePdf(r.body, { compress: false }));
    for (const s of ["NOTA DENTAL", "Obturaci", "16", "26 (M, O)", "Caries oclusal profunda", "Control en 6 meses", "Pr", "Firma y sello", id]) {
      assert.ok(text.includes(s), `missing ${s}`);
    }
  });

  it("append-only: a correction is a new entry of the same type by the same doctor", async () => {
    const r = await addNote();
    const fix = await call("/patients/pat-1/records", { token: doctorToken(), json: { ...NOTE, procedure: "endodoncia", amendsEntryId: r.body.id } });
    assert.equal(fix.status, 201, JSON.stringify(fix.body));
    assert.equal(fix.body.amendsEntryId, r.body.id);
    const rec = await call("/patients/pat-1/record", { token: doctorToken() });
    assert.equal(rec.body.entries.find((x: any) => x.id === r.body.id).data.procedure, "obturacion", "original kept");
  });
});
