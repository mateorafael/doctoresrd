/**
 * EMR phase 2: record entries (expediente), permissions per role, access log on
 * every view / add / print / download (fail closed), amendments instead of
 * edits, doctor-edited medical bio, prescription PDF.
 */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import type { RecordEntry } from "@doctoresrd/shared";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { DEMO_LAB_EMAIL, DEMO_PATIENT_CEDULA, DEMO_PATIENT_EMAIL, DEMO_PHARMACY_EMAIL, resetAccountsForTests } from "../data/accountStore";
import { MemoryAccessLogRepository, resetAccessLogForTests, type AccessLogRepository } from "../data/accessLog";
import { MemoryRecordRepository, resetRecordStoreForTests } from "../data/recordStore";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { resetLoginFailEventsForTests } from "../routes/auth";
import { extractPdfText } from "../services/prescriptionPdf";
import { renderLabOrderPdf } from "../services/labOrderPdf";
import { getDoctor } from "../data/fake";
import { parseLabTests } from "../routes/records";

const DEMO_PASSWORD = "password123";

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


const ORDER = {
  type: "lab_order",
  locationId: "loc-1",
  reason: "Control de diabetes",
  urgency: "urgent",
  fasting: true,
  tests: [{ name: "Hemograma completo" }, { name: "Glucosa en ayunas" }, { name: "HbA1c" }],
  body: "Enviar resultados por la app.",
};

async function makeOrder(token = doctorToken(), over: Record<string, unknown> = {}) {
  await lookup(token);
  const r = await call("/patients/pat-1/records", { token, json: { ...ORDER, ...over } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body as RecordEntry;
}

const labFulfilled = () => accessLog.all().filter((x) => x.action === "lab_order.fulfill");

describe("lab orders: creation (doctor)", () => {
  it("signs an order with a frozen snapshot, dated now, and logs it", async () => {
    const e = await makeOrder();
    assert.equal(e.type, "lab_order");
    assert.equal(e.data.kind, "lab_order");
    const d = e.data as any;
    assert.deepEqual(d.tests.map((x: any) => x.name), ["Hemograma completo", "Glucosa en ayunas", "HbA1c"]);
    assert.equal(d.reason, "Control de diabetes");
    assert.equal(d.urgency, "urgent");
    assert.equal(d.fasting, true);
    assert.equal(d.prescriber.name, getDoctor("doc-1")!.name);
    assert.ok(d.prescriber.exequatur, "doctor name + exequátur are printed");
    assert.ok(d.prescriber.institutionName && d.prescriber.institutionAddress);
    assert.equal(d.patient.name.length > 0, true);
    assert.equal(e.title, "Hemograma completo, Glucosa en ayunas, HbA1c");
    assert.ok(Math.abs(Date.parse(e.occurredAt) - Date.now()) < 60_000, "dated when signed");
    assert.equal(e.fulfilledAt, null);
    assert.match(e.signedByCredential ?? "", /Exequátur/);
    assert.ok(accessLog.all().some((x) => x.action === "record.add" && x.entity === `record:${e.id}` && x.actorType === "doctor"));
  });

  it("urgency defaults to routine; duplicate tests collapse", async () => {
    const e = await makeOrder(doctorToken(), { urgency: undefined, fasting: undefined, tests: ["TSH", "tsh", { name: "T4 libre" }] });
    const d = e.data as any;
    assert.equal(d.urgency, "routine");
    assert.equal(d.fasting, false);
    assert.deepEqual(d.tests.map((x: any) => x.name), ["TSH", "T4 libre"]);
  });

  it("validates tests, reason, urgency, institution, attachments", async () => {
    const token = doctorToken();
    await lookup(token);
    const post = (over: Record<string, unknown>) => call("/patients/pat-1/records", { token, json: { ...ORDER, ...over } });
    let r = await post({ tests: [] });
    assert.equal(r.body.code, "TESTS_REQUIRED");
    r = await post({ tests: [{ name: "  " }] });
    assert.equal(r.body.code, "INVALID_TEST");
    r = await post({ tests: Array.from({ length: 31 }, (_, i) => `Estudio ${i}`) });
    assert.equal(r.body.code, "TOO_MANY_TESTS");
    r = await post({ reason: "" });
    assert.equal(r.body.code, "REASON_REQUIRED");
    r = await post({ reason: undefined });
    assert.equal(r.body.code, "REASON_REQUIRED");
    r = await post({ urgency: "whenever" });
    assert.equal(r.body.code, "INVALID_URGENCY");
    r = await post({ fasting: "yes" });
    assert.equal(r.body.code, "INVALID_FASTING");
    r = await post({ attachments: [{ fileName: "x.pdf", dataBase64: "AAAA" }] });
    assert.equal(r.body.code, "ATTACHMENTS_NOT_ALLOWED");
    r = await post({ locationId: undefined, institutionName: "Centro X" });
    assert.equal(r.body.code, "INSTITUTION_REQUIRED");
    for (const x of [400]) assert.equal(r.status, x);
    assert.equal((await records.listForPatient("pat-1", ["lab_order"])).length, 0, "nothing was written");
  });

  it("parseLabTests: strings or objects, trims, caps", () => {
    assert.deepEqual(parseLabTests([" Orina  completa ", { name: "VIH" }]), [{ name: "Orina completa" }, { name: "VIH" }]);
    assert.ok(!Array.isArray(parseLabTests("x")));
    assert.ok(!Array.isArray(parseLabTests([{ name: "x".repeat(201) }])));
  });

  it("an unverified doctor cannot create orders; patients, pharmacies and labs cannot either", async () => {
    const unverified = getDoctor("doc-2")!;
    const prev = unverified.verificationStatus;
    unverified.verificationStatus = "pending" as any;
    try {
      const t = doctorToken("doc-2");
      const r = await call("/patients/lookup", { token: t, json: { cedula: DEMO_PATIENT_CEDULA } });
      assert.equal(r.status, 403);
      const w = await call("/patients/pat-1/records", { token: t, json: ORDER });
      assert.equal(w.status, 403);
    } finally {
      unverified.verificationStatus = prev;
    }
    for (const [kind, email] of [["laboratory", DEMO_LAB_EMAIL], ["pharmacy", DEMO_PHARMACY_EMAIL], ["patient", DEMO_PATIENT_EMAIL]] as const) {
      const token = await login(kind, email);
      const r = await call("/patients/pat-1/records", { token, json: ORDER });
      assert.equal(r.status, 403, kind);
    }
    assert.equal((await call("/patients/pat-1/records", { json: ORDER })).status, 401);
  });
});

describe("lab orders: who sees them", () => {
  it("patient sees the order in the own record; pharmacy never; lab sees ONLY orders and results", async () => {
    const e = await makeOrder();
    const pt = await login("patient", DEMO_PATIENT_EMAIL);
    const mine = await call("/patients/me/record", { token: pt });
    assert.ok(mine.body.entries.some((x: RecordEntry) => x.id === e.id && x.type === "lab_order"));

    const ph = await login("pharmacy", DEMO_PHARMACY_EMAIL);
    await lookup(ph);
    const pv = await call("/patients/pat-1/record", { token: ph });
    assert.ok(pv.body.entries.every((x: RecordEntry) => x.type === "prescription"));

    const lab = await login("laboratory", DEMO_LAB_EMAIL);
    const noLookup = await call("/patients/pat-1/record", { token: lab });
    assert.equal(noLookup.status, 403);
    assert.equal(noLookup.body.code, "LOOKUP_REQUIRED");
    const info = await lookup(lab);
    assert.equal(info, "pat-1");
    const lv = await call("/patients/pat-1/record", { token: lab });
    assert.equal(lv.status, 200);
    assert.deepEqual(lv.body.visibleTypes, ["lab_order", "lab_result"]);
    assert.ok(lv.body.entries.some((x: RecordEntry) => x.id === e.id));
    assert.ok(lv.body.entries.every((x: RecordEntry) => x.type === "lab_order" || x.type === "lab_result"));
    assert.equal(lv.body.canFulfill, true);
    assert.deepEqual(lv.body.canAddTypes, []);
    assert.ok(accessLog.all().some((x) => x.actorType === "laboratory" && x.action === "record.view"));
  });

  it("the doctor still sees every type; a lab can still add results", async () => {
    await makeOrder();
    const doc = await call("/patients/pat-1/record", { token: doctorToken() });
    assert.ok(doc.body.entries.some((x: RecordEntry) => x.type === "note"));
    assert.equal(doc.body.canFulfill, false);
    const lab = await login("laboratory", DEMO_LAB_EMAIL);
    await lookup(lab);
    const r = await call("/patients/pat-1/records", {
      token: lab,
      json: { type: "lab_result", title: "Hemograma", body: "Normal", occurredAt: new Date().toISOString() },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  });
});

describe("lab orders: Procesada por X, exactly once", () => {
  it("laboratory processes once; the second attempt is rejected naming who did it", async () => {
    const e = await makeOrder();
    const lab = await login("laboratory", DEMO_LAB_EMAIL);
    await lookup(lab);
    const ok = await call(`/records/${e.id}/fulfill`, { token: lab, json: {} });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.ok(ok.body.fulfilledAt);
    assert.equal(ok.body.fulfilledByName, "Laboratorio Clínico Duarte");
    assert.equal(labFulfilled().length, 1);
    assert.equal(labFulfilled()[0]!.entity, `record:${e.id}`);
    assert.equal(labFulfilled()[0]!.actorType, "laboratory");

    const again = await call(`/records/${e.id}/fulfill`, { token: lab, json: {} });
    assert.equal(again.status, 409);
    assert.equal(again.body.code, "ALREADY_PROCESSED");
    assert.match(again.body.error.message, /procesada por Laboratorio Clínico Duarte/);
    assert.equal(labFulfilled().length, 1, "no second audit row");
    const view = await call("/patients/pat-1/record", { token: lab });
    assert.equal(view.body.entries.find((x: RecordEntry) => x.id === e.id).fulfilledByName, "Laboratorio Clínico Duarte");
  });

  it("optional results-portal link (https only) + access code + note; no lab file uploads", async () => {
    const lab = await login("laboratory", DEMO_LAB_EMAIL);
    await lookup(lab);
    const e = await makeOrder();
    for (const bad of ["http://lab.do/r", "javascript:alert(1)", "https://user:pw@lab.do/x", "notaurl"]) {
      const r = await call(`/records/${e.id}/fulfill`, { token: lab, json: { resultsUrl: bad } });
      assert.equal(r.status, 400, bad);
    }
    const ok = await call(`/records/${e.id}/fulfill`, {
      token: lab,
      json: { resultsUrl: " https://resultados.lab.do/r?id=9 ", accessCode: "AB-123", note: "Listos el lunes" },
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.deepEqual(ok.body.labResults, { url: "https://resultados.lab.do/r?id=9", accessCode: "AB-123", note: "Listos el lunes" });
    const view = await call("/patients/pat-1/record", { token: lab });
    assert.equal(view.body.entries.find((x: RecordEntry) => x.id === e.id).labResults.url, "https://resultados.lab.do/r?id=9");
    assert.deepEqual(view.body.canAddTypes, []);
    const up = await call("/patients/pat-1/records", {
      token: lab,
      json: { type: "lab_result", title: "X", body: "", occurredAt: new Date().toISOString(), attachments: [{ fileName: "a.png", mimeType: "image/png", dataBase64: "AAAA" }] },
    });
    assert.equal(up.status, 400);
    assert.equal(up.body.code ?? up.body.error?.code, "LAB_FILES_DISABLED");
  });

  it("two simultaneous requests: exactly one wins", async () => {
    const e = await makeOrder();
    const lab = await login("laboratory", DEMO_LAB_EMAIL);
    await lookup(lab);
    const rs = await Promise.all([1, 2, 3].map(() => call(`/records/${e.id}/fulfill`, { token: lab, json: {} })));
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409, 409]);
    assert.equal(labFulfilled().length, 1);
  });

  it("only laboratories process orders; pharmacies, doctors and patients can't; labs can't touch prescriptions", async () => {
    const e = await makeOrder();
    const doc = doctorToken();
    assert.equal((await call(`/records/${e.id}/fulfill`, { token: doc, json: {} })).status, 403);
    const pt = await login("patient", DEMO_PATIENT_EMAIL);
    assert.equal((await call(`/records/${e.id}/fulfill`, { token: pt, json: {} })).status, 403);
    assert.equal((await call(`/records/${e.id}/fulfill`, { json: {} })).status, 401);
    const ph = await login("pharmacy", DEMO_PHARMACY_EMAIL);
    await lookup(ph);
    assert.equal((await call(`/records/${e.id}/fulfill`, { token: ph, json: {} })).status, 404, "pharmacies can't even see orders");
    const lab = await login("laboratory", DEMO_LAB_EMAIL);
    // not looked up yet
    const r0 = await call(`/records/${e.id}/fulfill`, { token: lab, json: {} });
    assert.equal(r0.status, 403);
    assert.equal(r0.body.code, "LOOKUP_REQUIRED");
    await lookup(lab);
    assert.equal((await call("/records/rec-demo-rx/fulfill", { token: lab, json: {} })).status, 404);
    assert.equal((await call("/records/rec-demo-note/fulfill", { token: lab, json: {} })).status, 404);
    assert.equal(labFulfilled().length, 0);
    assert.equal((await records.get(e.id))!.fulfilledAt, null);
    // and a pharmacy dispensing path never marks orders
    assert.equal((await call("/records/rec-demo-rx/fulfill", { token: ph, json: {} })).status, 200);
  });

  it("fail closed: when the access log can't be written the order is NOT marked", async () => {
    const e = await makeOrder();
    const lab = await login("laboratory", DEMO_LAB_EMAIL);
    await lookup(lab);
    const failing: AccessLogRepository = {
      storage: "memory",
      async append() {
        throw new Error("db down");
      },
      lookupHistory: accessLog.lookupHistory.bind(accessLog),
      forPatient: accessLog.forPatient.bind(accessLog),
      hasLookedUp: accessLog.hasLookedUp.bind(accessLog),
      search: accessLog.search.bind(accessLog),
    };
    resetAccessLogForTests(failing);
    const r = await call(`/records/${e.id}/fulfill`, { token: lab, json: {} });
    assert.equal(r.status, 503);
    assert.equal(r.body.code, "ACCESS_LOG_FAILED");
    assert.equal((await records.get(e.id))!.fulfilledAt, null);
    resetAccessLogForTests(accessLog);
    assert.equal((await call(`/records/${e.id}/fulfill`, { token: lab, json: {} })).status, 200);
  });
});

describe("lab orders: corrections", () => {
  it("a corrected order can't be processed; the correction can", async () => {
    const e = await makeOrder();
    const doc = doctorToken();
    const fix = await call("/patients/pat-1/records", { token: doc, json: { ...ORDER, amendsEntryId: e.id, tests: ["Hemograma completo", "Creatinina"] } });
    assert.equal(fix.status, 201, JSON.stringify(fix.body));
    const lab = await login("laboratory", DEMO_LAB_EMAIL);
    await lookup(lab);
    const old = await call(`/records/${e.id}/fulfill`, { token: lab, json: {} });
    assert.equal(old.status, 409);
    assert.equal(old.body.code, "LAB_ORDER_CORRECTED");
    assert.equal((await call(`/records/${fix.body.id}/fulfill`, { token: lab, json: {} })).status, 200);
  });

  it("a processed order can't be corrected (409); only the author may correct", async () => {
    const e = await makeOrder();
    const lab = await login("laboratory", DEMO_LAB_EMAIL);
    await lookup(lab);
    assert.equal((await call(`/records/${e.id}/fulfill`, { token: lab, json: {} })).status, 200);
    const r = await call("/patients/pat-1/records", { token: doctorToken(), json: { ...ORDER, amendsEntryId: e.id } });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, "LAB_ORDER_PROCESSED");
    const other = await makeOrder();
    const t2 = doctorToken("doc-2");
    const d2 = getDoctor("doc-2")!;
    const prev = d2.verificationStatus;
    d2.verificationStatus = "verified" as any;
    try {
      await call("/patients/lookup", { token: t2, json: { cedula: DEMO_PATIENT_CEDULA } });
      const x = await call("/patients/pat-1/records", { token: t2, json: { ...ORDER, amendsEntryId: other.id } });
      assert.equal(x.status, 403);
    } finally {
      d2.verificationStatus = prev;
    }
  });
});

describe("lab orders: PDF", () => {
  it("the author, the patient and the lab download it (logged); pharmacies can't", async () => {
    const e = await makeOrder();
    const doc = await call(`/records/${e.id}/pdf`, { token: doctorToken() });
    assert.equal(doc.status, 200);
    assert.equal(doc.headers.get("content-type"), "application/pdf");
    assert.ok(doc.bytes.subarray(0, 5).equals(Buffer.from("%PDF-")));
    assert.match(doc.headers.get("content-disposition") ?? "", /orden-laboratorio-/);
    assert.ok(accessLog.all().some((x) => x.action === "record.print" && x.entity === `record:${e.id}`));
    const pt = await login("patient", DEMO_PATIENT_EMAIL);
    assert.equal((await call(`/records/${e.id}/pdf`, { token: pt })).status, 200);
    const lab = await login("laboratory", DEMO_LAB_EMAIL);
    await lookup(lab);
    assert.equal((await call(`/records/${e.id}/pdf`, { token: lab })).status, 200);
    const ph = await login("pharmacy", DEMO_PHARMACY_EMAIL);
    await lookup(ph);
    assert.equal((await call(`/records/${e.id}/pdf`, { token: ph })).status, 404);
  });

  it("prints doctor name, exequátur, institution, tests, reason, urgency, date/time and Procesada por", async () => {
    const e = await makeOrder();
    const pdf = extractPdfText(await renderLabOrderPdf(e, { compress: false }));
    for (const s of ["ORDEN DE LABORATORIO", "Hemograma completo", "Glucosa en ayunas", "HbA1c", "Control de diabetes", "Urgente", "ayunas", "Exequ", "Fecha y hora", e.id]) {
      assert.ok(pdf.includes(s), `missing ${s}`);
    }
    assert.ok(pdf.includes(getDoctor("doc-1")!.name.replace(/[^\x20-\x7e]/g, "").slice(0, 5)));
    const done = { ...e, fulfilledAt: new Date().toISOString(), fulfilledByName: "Lab Norte" };
    assert.ok(extractPdfText(await renderLabOrderPdf(done, { compress: false })).includes("PROCESADA por Lab Norte"));
  });
});
