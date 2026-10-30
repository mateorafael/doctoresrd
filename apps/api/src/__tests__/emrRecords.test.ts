/**
 * EMR phase 2: record entries (expediente), permissions per role, access log on
 * every view / add / print / download (fail closed), amendments instead of
 * edits, doctor-edited medical bio, prescription PDF.
 */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  addableEntryTypes,
  canAddEntryType,
  canEditMedicalBio,
  canViewEntryType,
  compareEntriesNewestFirst,
  normalizeBioList,
  signedByLine,
  type RecordEntry,
} from "@doctoresrd/shared";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { DEMO_LAB_EMAIL, DEMO_PATIENT_CEDULA, DEMO_PATIENT_EMAIL, DEMO_PHARMACY_EMAIL, resetAccountsForTests } from "../data/accountStore";
import { MemoryAccessLogRepository, resetAccessLogForTests, type AccessLogRepository } from "../data/accessLog";
import { MemoryRecordRepository, demoPdfBytes, resetRecordStoreForTests } from "../data/recordStore";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { resetLoginFailEventsForTests } from "../routes/auth";
import { extractPdfText, renderPrescriptionPdf } from "../services/prescriptionPdf";
import { safeFileName, sniffAttachmentMime } from "../routes/records";

const DEMO_PASSWORD = "password123";
const TINY_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

let server: Server;
let base = "";
let accessLog: MemoryAccessLogRepository;
let records: MemoryRecordRepository;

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
  records = resetRecordStoreForTests() as MemoryRecordRepository;
});

type Res = { status: number; body: any; text: string; headers: Headers; bytes: Buffer };

async function call(
  path: string,
  init: RequestInit & { token?: string; json?: unknown } = {}
): Promise<Res> {
  const { token, json, ...rest } = init;
  const res = await fetch(`${base}${path}`, {
    ...rest,
    ...(json !== undefined ? { method: rest.method ?? "POST", body: JSON.stringify(json) } : {}),
    headers: {
      ...(json !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      "User-Agent": "emr-records-test",
    },
  });
  const bytes = Buffer.from(await res.arrayBuffer());
  const text = bytes.toString("utf8");
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* binary */
  }
  return { status: res.status, body, text, headers: res.headers, bytes };
}

async function login(kind: "patient" | "pharmacy" | "laboratory", email: string): Promise<string> {
  const r = await call(`/auth/${kind}/login`, { json: { email, password: DEMO_PASSWORD } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.token as string;
}

const doctorToken = (id = "doc-1") => signToken({ sub: id, role: "doctor", email: `${id}@example.com` });

async function lookup(token: string): Promise<string> {
  const r = await call("/patients/lookup", { token, json: { cedula: DEMO_PATIENT_CEDULA } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.id as string;
}

const RX = {
  type: "prescription",
  locationId: "loc-1",
  diagnosis: "Faringitis aguda",
  medications: [
    {
      name: "Amoxicilina",
      concentration: "500 mg",
      form: "Cápsula",
      dose: "1 cápsula",
      frequency: "cada 8 horas",
      duration: "7 días",
      quantity: "21 cápsulas",
      instructions: "Tomar con alimentos",
    },
  ],
  body: "Volver si persiste la fiebre.",
};

const actions = () => accessLog.all().map((r) => `${r.actorType}:${r.action}`);

/* ------------------------------------------------------------------ */

describe("permission matrix (shared)", () => {
  it("doctor adds any type; lab only lab results; pharmacy and patient add nothing", () => {
    assert.deepEqual(addableEntryTypes("doctor"), [
      "note",
      "medical_procedure",
      "dental_procedure",
      "dental_note",
      "dental_images",
      "prescription",
      "lab_order",
      "lab_result",
      "vaccination",
    ]);
    assert.deepEqual(addableEntryTypes("laboratory"), ["lab_result"]);
    assert.deepEqual(addableEntryTypes("pharmacy"), []);
    assert.deepEqual(addableEntryTypes("patient"), []);
    assert.equal(canAddEntryType("laboratory", "prescription"), false);
    assert.equal(canAddEntryType("admin", "note"), false);
  });

  it("pharmacy views ONLY prescriptions; others view all", () => {
    assert.equal(canViewEntryType("pharmacy", "prescription"), true);
    for (const t of ["note", "lab_order", "lab_result", "vaccination", "medical_procedure", "dental_procedure"] as const) {
      assert.equal(canViewEntryType("pharmacy", t), false, t);
      assert.equal(canViewEntryType("laboratory", t), t === "lab_order" || t === "lab_result", t);
      assert.equal(canViewEntryType("doctor", t), true, t);
      assert.equal(canViewEntryType("patient", t), true, t);
    }
    assert.equal(canViewEntryType("nobody", "note"), false);
  });

  it("only doctors edit the medical bio", () => {
    assert.equal(canEditMedicalBio("doctor"), true);
    for (const r of ["patient", "pharmacy", "laboratory", "admin"]) assert.equal(canEditMedicalBio(r), false);
  });

  it("helpers: signed-by line, newest-first order, bio lists", () => {
    assert.equal(
      signedByLine({ signedByName: "Dra. Ana", signedByCredential: "Exequátur 1", institution: "Clínica X" }),
      "Dra. Ana, Exequátur 1 — Clínica X"
    );
    const a = { id: "a", occurredAt: "2026-01-01T00:00:00Z", createdAt: "2026-01-01T00:00:00Z" };
    const b = { id: "b", occurredAt: "2026-02-01T00:00:00Z", createdAt: "2026-01-01T00:00:00Z" };
    assert.deepEqual([a, b].sort(compareEntriesNewestFirst).map((x) => x.id), ["b", "a"]);
    assert.deepEqual(normalizeBioList("Diabetes, hipertensión, diabetes,  "), ["Diabetes", "hipertensión"]);
    assert.equal(normalizeBioList([1]), null);
    assert.equal(normalizeBioList(["x".repeat(81)]), null);
  });

  it("attachments: real type by magic bytes, safe file names", () => {
    assert.equal(sniffAttachmentMime(demoPdfBytes()), "application/pdf");
    assert.equal(sniffAttachmentMime(Buffer.from(TINY_PNG, "base64")), "image/png");
    assert.equal(sniffAttachmentMime(Buffer.from("<html><script>alert(1)</script>")), null);
    assert.equal(safeFileName("../../etc/passwd.pdf", "application/pdf"), "passwd.pdf");
    assert.equal(safeFileName('res"ul<t>.exe', "image/png"), "result.png");
    assert.equal(safeFileName("", "image/jpeg"), "adjunto.jpg");
  });
});

describe("patient: own record, read-only", () => {
  it("sees the full record newest first; the view is logged", async () => {
    const token = await login("patient", DEMO_PATIENT_EMAIL);
    const r = await call("/patients/me/record", { token });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-store");
    const types = (r.body.entries as RecordEntry[]).map((e) => e.type);
    assert.deepEqual(types, ["prescription", "note", "lab_result", "vaccination"]);
    assert.equal(r.body.visibleTypes, "all");
    assert.deepEqual(r.body.canAddTypes, []);
    assert.equal(r.body.canEditBio, false);
    assert.deepEqual(r.body.patient.allergies, ["Penicilina"]);
    assert.deepEqual(actions(), ["patient:record.view"]);
    assert.equal(accessLog.all()[0].entity, "patient:pat-1");
  });

  it("cannot open other records, add entries or edit the bio", async () => {
    const token = await login("patient", DEMO_PATIENT_EMAIL);
    assert.equal((await call("/patients/pat-2/record", { token })).status, 403);
    assert.equal((await call("/patients/pat-1/records", { token, json: { type: "note", title: "x", body: "y" } })).status, 403);
    assert.equal((await call("/patients/pat-1/bio", { token, method: "PATCH", json: { bloodType: "A+" } })).status, 403);
    assert.equal(records.count(), 4);
  });

  it("can download own prescription PDF and lab attachment (both logged)", async () => {
    const token = await login("patient", DEMO_PATIENT_EMAIL);
    const pdf = await call("/records/rec-demo-rx/pdf", { token });
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get("content-type"), "application/pdf");
    assert.equal(pdf.bytes.subarray(0, 5).toString(), "%PDF-");
    const rec = await call("/patients/me/record", { token });
    const lab = (rec.body.entries as RecordEntry[]).find((e) => e.type === "lab_result")!;
    const file = await call(`/records/${lab.id}/attachments/${lab.attachments[0]!.id}`, { token });
    assert.equal(file.status, 200);
    assert.equal(file.headers.get("content-type"), "application/pdf");
    assert.match(file.headers.get("content-disposition") ?? "", /^attachment;/);
    assert.equal(file.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(actions(), ["patient:record.print", "patient:record.view", "patient:record.attachment_view"]);
  });

  it("other accounts can't use /patients/me/record", async () => {
    assert.equal((await call("/patients/me/record", { token: doctorToken() })).status, 403);
    assert.equal((await call("/patients/me/record")).status, 401);
  });
});

describe("opening a record requires a logged cédula lookup", () => {
  it("doctor: 403 LOOKUP_REQUIRED before, 200 after; every open logged", async () => {
    const token = doctorToken();
    let r = await call("/patients/pat-1/record", { token });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, "LOOKUP_REQUIRED");
    assert.equal(r.body.entries, undefined);
    await lookup(token);
    r = await call("/patients/pat-1/record", { token });
    assert.equal(r.status, 200);
    assert.equal(r.body.entries.length, 4);
    assert.equal(r.body.canEditBio, true);
    await call("/patients/pat-1/record", { token });
    assert.deepEqual(actions(), ["doctor:patient.lookup", "doctor:record.view", "doctor:record.view"]);
  });

  it("doctor without verified exequátur is refused even after a lookup elsewhere", async () => {
    const r = await call("/patients/pat-1/record", { token: doctorToken("doc-3") });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, "VERIFICATION_REQUIRED");
  });

  it("unknown patient → 404", async () => {
    const r = await call("/patients/pat-nope/record", { token: doctorToken() });
    assert.equal(r.status, 404);
  });
});

describe("pharmacy: prescriptions only", () => {
  it("sees only prescriptions + basic patient info; cannot add; can print the receta", async () => {
    const token = await login("pharmacy", DEMO_PHARMACY_EMAIL);
    await lookup(token);
    const r = await call("/patients/pat-1/record", { token });
    assert.equal(r.status, 200);
    assert.deepEqual((r.body.entries as RecordEntry[]).map((e) => e.type), ["prescription"]);
    assert.deepEqual(r.body.visibleTypes, ["prescription"]);
    assert.deepEqual(r.body.canAddTypes, []);
    assert.equal(r.body.patient.name, "Juan Pérez");
    assert.equal(r.body.patient.email, undefined);

    const add = await call("/patients/pat-1/records", { token, json: { type: "lab_result", title: "x", body: "y" } });
    assert.equal(add.status, 403);

    const pdf = await call("/records/rec-demo-rx/pdf", { token });
    assert.equal(pdf.status, 200);
    // Non-prescription entries don't exist for a pharmacy.
    assert.equal((await call("/records/rec-demo-lab/pdf", { token })).status, 404);
    const lab = await records.get("rec-demo-lab");
    assert.equal((await call(`/records/rec-demo-lab/attachments/${lab!.attachments[0]!.id}`, { token })).status, 404);
    assert.deepEqual(actions(), ["pharmacy:patient.lookup", "pharmacy:record.view", "pharmacy:record.print"]);
  });
});

describe("laboratory: views record, adds ONLY lab results", () => {
  before(() => {
    process.env.LAB_FILE_UPLOADS = "1";
  });
  after(() => {
    delete process.env.LAB_FILE_UPLOADS;
  });
  // Legacy lab files (uploads are off by default now; LAB_FILE_UPLOADS=1 re-enables them).
  it("adds a lab result with a PDF and an image; both logged and downloadable", async () => {
    const token = await login("laboratory", DEMO_LAB_EMAIL);
    await lookup(token);
    const view = await call("/patients/pat-1/record", { token });
    // Labs only see lab orders and lab results (like pharmacies only see prescriptions).
    assert.ok(view.body.entries.every((x: RecordEntry) => x.type === "lab_order" || x.type === "lab_result"));
    assert.deepEqual(view.body.visibleTypes, ["lab_order", "lab_result"]);
    assert.deepEqual(view.body.canAddTypes, []);
    assert.equal(view.body.canEditBio, false);

    const pdf = demoPdfBytes("Glucosa 98 mg/dL");
    const r = await call("/patients/pat-1/records", {
      token,
      json: {
        type: "lab_result",
        title: "Glucosa en ayunas",
        body: "98 mg/dL",
        occurredAt: "2026-10-01T12:00:00.000Z",
        signerName: "Lic. Pedro Ruiz, bioanalista",
        attachments: [
          { fileName: "glucosa.pdf", dataBase64: pdf.toString("base64") },
          { fileName: "foto.png", dataBase64: `data:image/png;base64,${TINY_PNG}` },
        ],
      },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const e = r.body as RecordEntry;
    assert.equal(e.authorType, "laboratory");
    assert.equal(e.signedByName, "Lic. Pedro Ruiz, bioanalista");
    assert.equal(e.signedByCredential, "Habilitación MISPAS LAB-0001");
    assert.equal(e.institution, "Laboratorio Clínico Duarte");
    assert.deepEqual(e.attachments.map((a) => [a.fileName, a.mimeType]), [
      ["glucosa.pdf", "application/pdf"],
      ["foto.png", "image/png"],
    ]);
    const add = accessLog.all().find((x) => x.action === "record.add")!;
    assert.equal(add.entity, `record:${e.id}`);
    assert.equal(add.actorType, "laboratory");

    const file = await call(`/records/${e.id}/attachments/${e.attachments[0]!.id}`, { token });
    assert.equal(file.status, 200);
    assert.ok(file.bytes.equals(pdf));
    assert.equal(accessLog.all().at(-1)!.action, "record.attachment_view");
  });

  it("cannot add any other type, cannot edit the bio, cannot correct a doctor's entry", async () => {
    const token = await login("laboratory", DEMO_LAB_EMAIL);
    await lookup(token);
    for (const type of ["prescription", "note", "vaccination", "medical_procedure", "dental_procedure"]) {
      const r = await call("/patients/pat-1/records", { token, json: { ...RX, type, title: "x", body: "y" } });
      assert.equal(r.status, 403, type);
      assert.equal(r.body.code, "ENTRY_TYPE_NOT_ALLOWED");
    }
    const bio = await call("/patients/pat-1/bio", { token, method: "PATCH", json: { bloodType: "A+" } });
    assert.equal(bio.status, 403);
    // A lab result signed by another lab/doctor can't be "corrected" by this lab.
    records.insert({
      id: "rec-other-lab",
      patientId: "pat-1",
      type: "lab_result",
      title: "Otro",
      body: "x",
      occurredAt: "2026-09-01T00:00:00.000Z",
      authorType: "doctor",
      authorId: "doc-1",
      signedByName: "Dra. María Fernández",
      signedByCredential: null,
      institution: null,
      data: { kind: "basic" },
      amendsEntryId: null,
    });
    const am = await call("/patients/pat-1/records", {
      token,
      json: { type: "lab_result", title: "Corr", body: "y", amendsEntryId: "rec-other-lab" },
    });
    assert.equal(am.status, 403);
    assert.equal(am.body.code, "AMENDMENT_NOT_AUTHOR");
    assert.equal(records.count(), 5);
  });

  // Legacy lab files (uploads are off by default now; LAB_FILE_UPLOADS=1 re-enables them).
  it("rejects disguised files (magic bytes), oversize and too many files", async () => {
    const token = await login("laboratory", DEMO_LAB_EMAIL);
    await lookup(token);
    const html = Buffer.from("<html><script>alert(1)</script></html>").toString("base64");
    let r = await call("/patients/pat-1/records", {
      token,
      json: { type: "lab_result", title: "x", attachments: [{ fileName: "r.pdf", dataBase64: html }] },
    });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "UNSUPPORTED_ATTACHMENT_TYPE");
    const big = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(5 * 1024 * 1024)]).toString("base64");
    r = await call("/patients/pat-1/records", { token, json: { type: "lab_result", title: "x", attachments: [{ dataBase64: big }] } });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "ATTACHMENT_TOO_LARGE");
    const six = Array.from({ length: 6 }, () => ({ dataBase64: TINY_PNG }));
    r = await call("/patients/pat-1/records", { token, json: { type: "lab_result", title: "x", attachments: six } });
    assert.equal(r.body.code, "TOO_MANY_ATTACHMENTS");
    r = await call("/patients/pat-1/records", { token, json: { type: "lab_result", title: "x" } });
    assert.equal(r.body.code, "RESULT_REQUIRED");
    assert.equal(records.count(), 4);
  });

  it("a lab without a plan can't open or add", async () => {
    const token = await login("laboratory", DEMO_LAB_EMAIL);
    await lookup(token);
    const { facilities } = await import("../data/accountStore");
    facilities.find((f) => f.id === "fac-2")!.subscriptionStatus = "none";
    assert.equal((await call("/patients/pat-1/record", { token })).body.code, "PLAN_REQUIRED");
    assert.equal(
      (await call("/patients/pat-1/records", { token, json: { type: "lab_result", title: "x", body: "y" } })).body.code,
      "PLAN_REQUIRED"
    );
  });
});

describe("doctor: entries, prescriptions, amendments, bio", () => {
  it("adds a prescription with every field a Dominican receta needs (snapshot) and the PDF renders them", async () => {
    const token = doctorToken();
    await lookup(token);
    let r = await call("/patients/pat-1/records", {
      token,
      json: { ...RX, medications: [{ ...RX.medications[0], quantity: "" }] },
    });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "MEDICATION_FIELD_REQUIRED");
    r = await call("/patients/pat-1/records", { token, json: { ...RX, medications: [] } });
    assert.equal(r.body.code, "MEDICATIONS_REQUIRED");

    const before = Date.now();
    r = await call("/patients/pat-1/records", { token, json: { ...RX, occurredAt: "2020-01-01T00:00:00Z" } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const e = r.body as RecordEntry;
    // Dated when signed (a back-dated receta is not accepted).
    assert.ok(Date.parse(e.occurredAt) >= before - 1000);
    assert.equal(e.title, "Amoxicilina 500 mg");
    assert.equal(e.signedByName, "Dra. María Fernández");
    assert.equal(e.signedByCredential, "Exequátur 12345");
    assert.equal(e.institution, "Clínica del Corazón");
    assert.equal(e.data.kind, "prescription");
    if (e.data.kind !== "prescription") throw new Error();
    assert.deepEqual(e.data.patient, { name: "Juan Pérez", cedula: "001-1234567-8", birthDate: "1990-05-10", age: e.data.patient.age, insurance: null });
    assert.ok((e.data.patient.age ?? 0) >= 36);
    assert.deepEqual(e.data.prescriber, {
      name: "Dra. María Fernández",
      specialty: "Cardiología — Cardiología intervencionista",
      exequatur: "12345",
      institutionName: "Clínica del Corazón",
      institutionAddress: "Av. Winston Churchill 1099, Santo Domingo",
      phone: "+1-809-555-0101",
    });
    assert.equal(e.data.diagnosis, "Faringitis aguda");
    assert.equal(e.fulfilledAt, null);

    const pdf = await renderPrescriptionPdf(e, { compress: false });
    assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
    const txt = extractPdfText(pdf);
    for (const s of [
      "Clínica del Corazón",
      "Av. Winston Churchill 1099, Santo Domingo",
      "+1-809-555-0101",
      "Dra. María Fernández",
      "Cardiología",
      "12345",
      "RECETA MÉDICA",
      "Fecha y hora:",
      "Juan Pérez",
      "001-1234567-8",
      "años",
      "Faringitis aguda",
      "Amoxicilina 500 mg",
      "Cápsula",
      "1 cápsula",
      "cada 8 horas",
      "7 días",
      "21 cápsulas",
      "Tomar con alimentos",
      "Volver si persiste la fiebre.",
      "Firma y sello",
      e.id,
    ]) {
      assert.ok(txt.includes(s), `PDF is missing «${s}»`);
    }
    const http = await call(`/records/${e.id}/pdf`, { token });
    assert.equal(http.status, 200);
    assert.match(http.headers.get("content-disposition") ?? "", /receta-\d{4}-\d{2}-\d{2}-rec-/);
  });

  it("prescription needs an institution name + address", async () => {
    const { getDoctor } = await import("../data/fake");
    const d = getDoctor("doc-1")!;
    const saved = d.locations;
    d.locations = [];
    try {
      const token = doctorToken();
      await lookup(token);
      const r = await call("/patients/pat-1/records", { token, json: { ...RX, locationId: undefined } });
      assert.equal(r.body.code, "INSTITUTION_REQUIRED");
      const ok = await call("/patients/pat-1/records", {
        token,
        json: { ...RX, locationId: undefined, institutionName: "Hospital X", institutionAddress: "Calle 1" },
      });
      assert.equal(ok.status, 201);
    } finally {
      d.locations = saved;
    }
  });

  it("adds every other type; validation errors don't create entries", async () => {
    const token = doctorToken();
    await lookup(token);
    for (const [type, extra] of [
      ["note", { title: "Control", body: "Estable" }],
      ["medical_procedure", { title: "Electrocardiograma", body: "Ritmo sinusal" }],
      ["dental_procedure", { title: "Limpieza", body: "" }],
      ["lab_result", { title: "Perfil lipídico", body: "LDL 120" }],
      ["vaccination", { title: "Tétanos", doseLabel: "Refuerzo", lot: "T-1" }],
    ] as const) {
      const r = await call("/patients/pat-1/records", { token, json: { type, ...extra } });
      assert.equal(r.status, 201, `${type}: ${JSON.stringify(r.body)}`);
    }
    assert.equal(records.count(), 9);
    assert.equal((await call("/patients/pat-1/records", { token, json: { type: "note", title: "x" } })).body.code, "BODY_REQUIRED");
    assert.equal((await call("/patients/pat-1/records", { token, json: { type: "note", body: "x" } })).body.code, "TITLE_REQUIRED");
    assert.equal((await call("/patients/pat-1/records", { token, json: { type: "bogus" } })).body.code, "INVALID_TYPE");
    const future = new Date(Date.now() + 86400000).toISOString();
    assert.equal(
      (await call("/patients/pat-1/records", { token, json: { type: "note", title: "x", body: "y", occurredAt: future } })).body.code,
      "INVALID_DATE"
    );
    assert.equal(records.count(), 9);
    const v = await call("/patients/pat-1/record", { token });
    const vac = (v.body.entries as RecordEntry[]).find((e) => e.title === "Tétanos")!;
    assert.deepEqual(vac.data, { kind: "vaccination", doseLabel: "Refuerzo", lot: "T-1" });
    assert.equal(actions().filter((a) => a === "doctor:record.add").length, 5);
  });

  it("corrections are new entries; the original stays; only its author can correct; PDF marks CORREGIDA", async () => {
    const token = doctorToken();
    await lookup(token);
    const orig = (await call("/patients/pat-1/records", { token, json: RX })).body as RecordEntry;
    const fix = await call("/patients/pat-1/records", {
      token,
      json: { ...RX, amendsEntryId: orig.id, medications: [{ ...RX.medications[0], quantity: "30 cápsulas" }] },
    });
    assert.equal(fix.status, 201);
    assert.equal(fix.body.amendsEntryId, orig.id);
    const view = await call("/patients/pat-1/record", { token });
    const o = (view.body.entries as RecordEntry[]).find((e) => e.id === orig.id)!;
    assert.deepEqual(o.amendedByEntryIds, [fix.body.id]);
    assert.equal((view.body.entries as RecordEntry[]).length, 6);

    let r = await call("/patients/pat-1/records", { token, json: { type: "note", title: "x", body: "y", amendsEntryId: orig.id } });
    assert.equal(r.body.code, "AMENDMENT_TYPE_MISMATCH");
    // Another verified doctor (same rights) still can't correct someone else's entry.
    const { getDoctor } = await import("../data/fake");
    const other = getDoctor("doc-2")!;
    const saved = { v: other.verificationStatus, s: other.subscriptionStatus, a: other.active };
    other.verificationStatus = "verified";
    try {
      const t2 = doctorToken("doc-2");
      await lookup(t2);
      r = await call("/patients/pat-1/records", { token: t2, json: { ...RX, amendsEntryId: orig.id } });
      if (r.status !== 403) assert.fail(JSON.stringify(r.body));
      assert.equal(r.body.code, "AMENDMENT_NOT_AUTHOR");
    } finally {
      other.verificationStatus = saved.v;
    }

    const stored = (await records.get(orig.id))!;
    const corrected = await renderPrescriptionPdf(stored, { compress: false, correctedBy: fix.body });
    assert.ok(extractPdfText(corrected).includes("CORREGIDA"));
  });

  it("there is no way to edit or delete an entry", async () => {
    const token = doctorToken();
    await lookup(token);
    for (const method of ["PUT", "PATCH", "DELETE"]) {
      const r = await call("/records/rec-demo-note", { token, method, json: { title: "hack" } });
      assert.equal(r.status, 404, method);
      const r2 = await call("/patients/pat-1/records/rec-demo-note", { token, method, json: { title: "hack" } });
      assert.equal(r2.status, 404, method);
    }
    assert.equal((await records.get("rec-demo-note"))!.title, "Consulta de control");
  });

  it("edits the medical bio (blood type, conditions, allergies); logged; patient sees it", async () => {
    const token = doctorToken();
    let r = await call("/patients/pat-1/bio", { token, method: "PATCH", json: { bloodType: "A+" } });
    assert.equal(r.body.code, "LOOKUP_REQUIRED");
    await lookup(token);
    r = await call("/patients/pat-1/bio", { token, method: "PATCH", json: { bloodType: "Z+" } });
    assert.equal(r.body.code, "INVALID_BLOOD_TYPE");
    r = await call("/patients/pat-1/bio", { token, method: "PATCH", json: { bloodType: "A-" } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.bloodType, "A-");
    assert.equal(r.body.bioUpdatedByName, "Dra. María Fernández");
    assert.equal(accessLog.all().at(-1)!.action, "patient.bio_update");
    // Lists are header tags now (one add / remove at a time, see patientTags.test.ts).
    r = await call("/patients/pat-1/tags", { token, json: { category: "allergy", tag: "Sulfa" } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual(r.body.patient.allergies, ["Penicilina", "Sulfa"]);
    assert.equal(accessLog.all().at(-1)!.action, "patient.tag_add");
    const pt = await login("patient", DEMO_PATIENT_EMAIL);
    const me = await call("/patients/me", { token: pt });
    assert.deepEqual(me.body.allergies, ["Penicilina", "Sulfa"]);
    // Patients still can't change it themselves.
    assert.equal((await call("/patients/me", { token: pt, method: "PATCH", json: { allergies: [] } })).status, 403);
  });
});

describe("fail closed: no access log row → no data, no change", () => {
  function failingLog(real: MemoryAccessLogRepository): AccessLogRepository {
    return {
      storage: "database",
      async append() {
        throw new Error("db down");
      },
      lookupHistory: real.lookupHistory.bind(real),
      forPatient: real.forPatient.bind(real),
      hasLookedUp: real.hasLookedUp.bind(real),
      search: real.search.bind(real),
    };
  }

  it("view, add, print, download and bio edits all fail with 503", async () => {
    const token = doctorToken();
    await lookup(token);
    resetAccessLogForTests(failingLog(accessLog));
    let r = await call("/patients/pat-1/record", { token });
    assert.equal(r.status, 503);
    assert.equal(r.body.code, "ACCESS_LOG_FAILED");
    assert.equal(r.body.entries, undefined);
    r = await call("/patients/pat-1/records", { token, json: { type: "note", title: "x", body: "y" } });
    assert.equal(r.status, 503);
    assert.equal(records.count(), 4);
    r = await call("/records/rec-demo-rx/pdf", { token });
    assert.equal(r.status, 503);
    assert.notEqual(r.bytes.subarray(0, 5).toString(), "%PDF-");
    const lab = (await records.get("rec-demo-lab"))!;
    r = await call(`/records/${lab.id}/attachments/${lab.attachments[0]!.id}`, { token });
    assert.equal(r.status, 503);
    r = await call("/patients/pat-1/bio", { token, method: "PATCH", json: { bloodType: "AB+" } });
    assert.equal(r.status, 503);
    const { getPatient } = await import("../data/accountStore");
    assert.equal(getPatient("pat-1")!.bloodType, "O+");
  });

  it("patient's own view fails closed too", async () => {
    const token = await login("patient", DEMO_PATIENT_EMAIL);
    resetAccessLogForTests(failingLog(accessLog));
    const r = await call("/patients/me/record", { token });
    assert.equal(r.status, 503);
  });
});
