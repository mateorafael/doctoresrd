/**
 * EMR phase 3: facility verification (RNC + habilitación MISPAS, admin review),
 * access re-checked on every request (plan + verification), patient tags
 * (continuous medications), pharmacy dispensing exactly once, admin logging.
 */
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { DGII_RNC_LOOKUP_URL, formatRnc, isDispensable, normalizeRnc, rncKind } from "@doctoresrd/shared";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import {
  DEMO_LAB_EMAIL,
  DEMO_PATIENT_CEDULA,
  DEMO_PATIENT_EMAIL,
  DEMO_PHARMACY_EMAIL,
  DEMO_PHARMACY_NO_PLAN_EMAIL,
  facilities,
  resetAccountsForTests,
} from "../data/accountStore";
import { MemoryAccessLogRepository, resetAccessLogForTests, type AccessLogRepository } from "../data/accessLog";
import { MemoryRecordRepository, resetRecordStoreForTests } from "../data/recordStore";
import { getDoctor } from "../data/fake";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { resetLoginFailEventsForTests } from "../routes/auth";
import { extractPdfText } from "../services/prescriptionPdf";

const DEMO_PASSWORD = "password123";
/** Phase 4: approving needs the habilitación expiry day (1 year ahead). */
const FUTURE_DAY = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const _TINY_PNG =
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

async function login(kind: "patient" | "pharmacy" | "laboratory", email: string, password = DEMO_PASSWORD): Promise<string> {
  const r = await call(`/auth/${kind}/login`, { json: { email, password } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.token as string;
}

const doctorToken = (id = "doc-1") => signToken({ sub: id, role: "doctor", email: `${id}@example.com` });
const adminToken = () => signToken({ sub: "admin-test", role: "admin", email: "admin@example.com" });

async function lookupStatus(token: string): Promise<{ status: number; code?: string }> {
  const r = await call("/patients/lookup", { token, json: { cedula: DEMO_PATIENT_CEDULA } });
  return { status: r.status, code: r.body?.code };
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
};

const PASSWORD = "Contraseña-Segura-2026";
const SIGNUP = {
  password: PASSWORD,
  name: "Farmacia Nueva — Naco",
  address: "Calle 2",
  phone: "809-555-2000",
  rnc: "1-01-12345-6",
  licenseNumber: "HAB-2026-77",
};

/** Text of a (compressed) PDFKit PDF as served by the API. */
function pdfText(pdf: Buffer): string {
  const src = pdf.toString("latin1");
  const out: string[] = [];
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const start = m.index + m[0].length;
    const end = src.indexOf("endstream", start);
    if (end < 0) break;
    try {
      out.push(inflateSync(pdf.subarray(start, end)).toString("latin1"));
    } catch {
      /* not deflate */
    }
  }
  return extractPdfText(Buffer.from(out.join("\n"), "latin1"));
}

function failingLog(real: AccessLogRepository): AccessLogRepository {
  return {
    storage: "memory",
    async append() {
      throw new Error("db down");
    },
    lookupHistory: real.lookupHistory.bind(real),
    forPatient: real.forPatient.bind(real),
    hasLookedUp: real.hasLookedUp.bind(real),
    search: real.search.bind(real),
  };
}

/* ------------------------------------------------------------------ */

describe("RNC helpers (shared)", () => {
  it("accepts 9-digit company RNC or 11-digit cédula, any dashes/spaces", () => {
    assert.equal(normalizeRnc("1-01-12345-6"), "101123456");
    assert.equal(normalizeRnc("001-1234567-8"), "00112345678");
    assert.equal(normalizeRnc(" 101 12345 6 "), "101123456");
    for (const bad of ["", "12345678", "1234567890", "123456789012", "abc", null, undefined, {}]) {
      assert.equal(normalizeRnc(bad as unknown), null, String(bad));
    }
    assert.equal(formatRnc("101123456"), "1-01-12345-6");
    assert.equal(formatRnc("00112345678"), "001-1234567-8");
    assert.equal(rncKind("101123456"), "company");
    assert.equal(rncKind("00112345678"), "person");
    assert.match(DGII_RNC_LOOKUP_URL, /^https:\/\/dgii\.gov\.do\//);
  });
});

describe("facility sign-up: RNC + habilitación required, starts pending", () => {
  it("rejects missing / malformed RNC and missing habilitación; Registro Mercantil optional", async () => {
    let r = await call("/auth/pharmacy/register", { json: { acceptTerms: true, ...SIGNUP, email: "a@f.do", rnc: undefined } });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "INVALID_RNC");
    r = await call("/auth/pharmacy/register", { json: { acceptTerms: true, ...SIGNUP, email: "a@f.do", rnc: "12345" } });
    assert.equal(r.body.code, "INVALID_RNC");
    r = await call("/auth/laboratory/register", { json: { acceptTerms: true, ...SIGNUP, email: "a@f.do", licenseNumber: "" } });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "LICENSE_REQUIRED");
    r = await call("/auth/laboratory/register", { json: { acceptTerms: true, ...SIGNUP, email: "a@f.do", licenseNumber: undefined } });
    assert.equal(r.body.code, "LICENSE_REQUIRED");
    r = await call("/auth/pharmacy/register", { json: { acceptTerms: true, ...SIGNUP, email: "a@f.do", registroMercantil: "<script>" } });
    assert.equal(r.body.code, "INVALID_REGISTRO_MERCANTIL");
    resetAllRateLimitsForTests();

    r = await call("/auth/pharmacy/register", { json: { acceptTerms: true, ...SIGNUP, email: "a@f.do", registroMercantil: "12345SD" } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.facility.rnc, "101123456");
    assert.equal(r.body.facility.registroMercantil, "12345SD");
    assert.equal(r.body.facility.licenseNumber, "HAB-2026-77");
    assert.equal(r.body.facility.verificationStatus, "pending");
    // Sole proprietor (cédula as RNC), no Registro Mercantil.
    r = await call("/auth/laboratory/register", { json: { acceptTerms: true, ...SIGNUP, email: "b@f.do", rnc: "001-1234567-8" } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.facility.rnc, "00112345678");
    assert.equal(r.body.facility.registroMercantil, null);
  });

  it("paying but unverified → VERIFICATION_REQUIRED; admin approval opens access; nothing logged while refused", async () => {
    const reg = await call("/auth/pharmacy/register", { json: { acceptTerms: true, ...SIGNUP, email: "c@f.do" } });
    const token = reg.body.token as string;
    const id = reg.body.facility.id as string;
    let r = await call("/facilities/me/billing/checkout", { token, json: {} });
    assert.equal(r.body.status.subscriptionStatus, "active");
    assert.equal(r.body.status.canLookupPatients, false);
    assert.deepEqual(await lookupStatus(token), { status: 403, code: "VERIFICATION_REQUIRED" });
    assert.equal(accessLog.all().filter((x) => x.actorId === id).length, 0);

    r = await call(`/admin/facilities/${id}/verification`, { method: "PATCH", token: adminToken(), json: { action: "approve", licenseVerifiedUntil: FUTURE_DAY } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.verificationStatus, "verified");
    assert.equal(r.body.verifiedBy, "admin-test");
    assert.equal((await lookupStatus(token)).status, 200);
    r = await call("/facilities/me", { token });
    assert.equal(r.body.verificationStatus, "verified");
    assert.equal(r.body.billing.canLookupPatients, true);
  });

  it("editing RNC / Registro Mercantil / habilitación sends it back to review; habilitación can't be cleared", async () => {
    const token = await login("pharmacy", DEMO_PHARMACY_EMAIL);
    assert.equal((await lookupStatus(token)).status, 200);
    let r = await call("/facilities/me", { method: "PATCH", token, json: { licenseNumber: "" } });
    assert.equal(r.body.code, "LICENSE_REQUIRED");
    r = await call("/facilities/me", { method: "PATCH", token, json: { rnc: "1" } });
    assert.equal(r.body.code, "INVALID_RNC");
    // Same values: no re-review.
    r = await call("/facilities/me", { method: "PATCH", token, json: { rnc: "1-01-00001-1", name: "Farmacia Central — Naco" } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.verificationStatus, "verified");
    r = await call("/facilities/me", { method: "PATCH", token, json: { registroMercantil: "999SD" } });
    assert.equal(r.body.verificationStatus, "pending");
    assert.equal(r.body.billing.canLookupPatients, false);
    assert.deepEqual(await lookupStatus(token), { status: 403, code: "VERIFICATION_REQUIRED" });
  });
});

describe("access is re-checked on every request (plan + verification)", () => {
  it("pharmacy: revoked verification or lapsed plan stops record access; fixing it restores it", async () => {
    const token = await login("pharmacy", DEMO_PHARMACY_EMAIL);
    assert.equal((await lookupStatus(token)).status, 200);
    assert.equal((await call("/patients/pat-1/record", { token })).status, 200);
    const f = facilities.find((x) => x.email === DEMO_PHARMACY_EMAIL)!;

    // Admin revokes (reject = revoke) → blocked at once, even for an already looked-up patient.
    let r = await call(`/admin/facilities/${f.id}/verification`, {
      method: "PATCH",
      token: adminToken(),
      json: { action: "reject", note: "RNC no coincide con DGII" },
    });
    assert.equal(r.status, 200);
    r = await call("/patients/pat-1/record", { token });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, "VERIFICATION_REQUIRED");
    assert.equal((await call("/records/rec-demo-rx/pdf", { token })).status, 403);
    assert.equal((await call("/records/rec-demo-rx/fulfill", { token, json: {} })).status, 403);
    r = await call("/facilities/me", { token });
    assert.equal(r.body.verificationStatus, "rejected");
    assert.equal(r.body.verificationNote, "RNC no coincide con DGII");

    await call(`/admin/facilities/${f.id}/verification`, { method: "PATCH", token: adminToken(), json: { action: "approve", licenseVerifiedUntil: FUTURE_DAY } });
    assert.equal((await call("/patients/pat-1/record", { token })).status, 200);

    // Plan lapses → blocked; renewed → back (the old lookup still counts: access never expires).
    const saved = { status: f.subscriptionStatus, renews: f.subscriptionRenewsAt, grace: f.paymentGraceUntil };
    f.subscriptionStatus = "canceled";
    r = await call("/patients/pat-1/record", { token });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, "PLAN_REQUIRED");
    f.subscriptionStatus = saved.status;
    f.subscriptionRenewsAt = saved.renews;
    f.paymentGraceUntil = saved.grace;
    assert.equal((await call("/patients/pat-1/record", { token })).status, 200);
  });

  it("laboratory must be verified to search or add results", async () => {
    const token = await login("laboratory", DEMO_LAB_EMAIL);
    await lookupStatus(token);
    const f = facilities.find((x) => x.email === DEMO_LAB_EMAIL)!;
    f.verificationStatus = "pending";
    assert.deepEqual(await lookupStatus(token), { status: 403, code: "VERIFICATION_REQUIRED" });
    const r = await call("/patients/pat-1/records", { token, json: { type: "lab_result", title: "Glucosa", body: "95 mg/dL" } });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, "VERIFICATION_REQUIRED");
  });

  it("doctor: an expired exequátur verification (licenseVerifiedUntil past) blocks access", async () => {
    const token = doctorToken();
    assert.equal((await lookupStatus(token)).status, 200);
    const d = getDoctor("doc-1")!;
    const saved = d.licenseVerifiedUntil;
    try {
      d.licenseVerifiedUntil = "2020-01-01T00:00:00.000Z";
      const r = await call("/patients/pat-1/record", { token });
      assert.equal(r.status, 403);
      assert.equal(r.body.code, "VERIFICATION_REQUIRED");
    } finally {
      d.licenseVerifiedUntil = saved;
    }
    assert.equal((await call("/patients/pat-1/record", { token })).status, 200);
  });
});

describe("patient tags: allergies, continuous medications, conditions", () => {
  it("doctor edits continuous meds; pharmacy sees allergies + meds; patient can't edit them", async () => {
    const doc = doctorToken();
    await lookupStatus(doc);
    // Tags are added one at a time through /tags (PATCH /bio no longer edits the lists).
    let r = await call("/patients/pat-1/tags", { token: doc, json: { category: "medication", tag: " Losartán 50 mg " } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual(r.body.patient.continuousMedications, ["Metformina 500 mg", "Losartán 50 mg"]);
    r = await call("/patients/pat-1/tags", { token: doc, json: { category: "medication", tag: "metformina 500 mg" } });
    assert.equal(r.body.code, "TAG_EXISTS");

    const ph = await login("pharmacy", DEMO_PHARMACY_EMAIL);
    await lookupStatus(ph);
    r = await call("/patients/pat-1/record", { token: ph });
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.body.patient.allergies));
    assert.deepEqual(r.body.patient.continuousMedications, ["Metformina 500 mg", "Losartán 50 mg"]);
    assert.equal(r.body.canFulfill, true);
    assert.ok(r.body.entries.every((e: { type: string }) => e.type === "prescription"));

    const pt = await login("patient", DEMO_PATIENT_EMAIL);
    r = await call("/patients/me", { method: "PATCH", token: pt, json: { continuousMedications: [] } });
    assert.equal(r.status, 403);
    r = await call("/patients/me/record", { token: pt });
    assert.equal(r.body.canFulfill, false);
    assert.deepEqual(r.body.patient.continuousMedications, ["Metformina 500 mg", "Losartán 50 mg"]);
  });
});

describe("pharmacy dispensing (Despachada), exactly once", () => {
  async function pharmacy(): Promise<string> {
    const token = await login("pharmacy", DEMO_PHARMACY_EMAIL);
    assert.equal((await lookupStatus(token)).status, 200);
    return token;
  }

  it("marks once, shows who/when to everyone, logs it; the second attempt fails", async () => {
    const token = await pharmacy();
    let r = await call("/records/rec-demo-rx/fulfill", { token, json: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.fulfilledByName, "Farmacia Central — Naco");
    assert.ok(r.body.fulfilledAt);
    assert.equal(isDispensable(r.body), false);
    const logRow = accessLog.all().find((x) => x.action === "prescription.fulfill")!;
    assert.equal(logRow.entity, "record:rec-demo-rx");
    assert.equal(logRow.actorType, "pharmacy");
    assert.equal(logRow.patientId, "pat-1");

    r = await call("/records/rec-demo-rx/fulfill", { token, json: {} });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, "ALREADY_DISPENSED");
    assert.match(JSON.stringify(r.body), /despachada por Farmacia Central — Naco el /);
    assert.equal(accessLog.all().filter((x) => x.action === "prescription.fulfill").length, 1);

    // Visible to the patient and the doctor; the PDF says so.
    const pt = await login("patient", DEMO_PATIENT_EMAIL);
    r = await call("/patients/me/record", { token: pt });
    const rx = r.body.entries.find((e: { id: string }) => e.id === "rec-demo-rx");
    assert.equal(rx.fulfilledByName, "Farmacia Central — Naco");
    const doc = doctorToken();
    await lookupStatus(doc);
    r = await call("/patients/pat-1/record", { token: doc });
    assert.ok(r.body.entries.find((e: { id: string }) => e.id === "rec-demo-rx").fulfilledAt);
    const pdf = await call("/records/rec-demo-rx/pdf", { token: pt });
    assert.equal(pdf.status, 200);
    assert.match(pdfText(pdf.bytes), /DESPACHADA por Farmacia Central . Naco el .+ m\. No volver a despachar\./);
    // Phase 4: correcting a dispensed prescription is allowed and voids it (emrPhase4.test.ts).
  });

  it("concurrent dispenses: exactly one wins", async () => {
    const t1 = await pharmacy();
    const results = await Promise.all(Array.from({ length: 6 }, () => call("/records/rec-demo-rx/fulfill", { token: t1, json: {} })));
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    assert.equal(results.filter((r) => r.status === 409).length, 5);
    assert.equal(accessLog.all().filter((x) => x.action === "prescription.fulfill").length, 1);
  });

  it("a corrected prescription can't be dispensed (the correction can)", async () => {
    const doc = doctorToken();
    await lookupStatus(doc);
    const orig = await call("/patients/pat-1/records", { token: doc, json: RX });
    assert.equal(orig.status, 201);
    const fix = await call("/patients/pat-1/records", { token: doc, json: { ...RX, amendsEntryId: orig.body.id } });
    assert.equal(fix.status, 201);
    const token = await pharmacy();
    let r = await call(`/records/${orig.body.id}/fulfill`, { token, json: {} });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, "PRESCRIPTION_CORRECTED");
    r = await call(`/records/${fix.body.id}/fulfill`, { token, json: {} });
    assert.equal(r.status, 200);
  });

  it("only pharmacies dispense; only prescriptions; unverified / unpaid / not looked-up pharmacies can't", async () => {
    const doc = doctorToken();
    await lookupStatus(doc);
    assert.equal((await call("/records/rec-demo-rx/fulfill", { token: doc, json: {} })).status, 403);
    const lab = await login("laboratory", DEMO_LAB_EMAIL);
    // Laboratories can't even see prescriptions (they only see lab orders / results).
    await lookupStatus(lab);
    assert.equal((await call("/records/rec-demo-rx/fulfill", { token: lab, json: {} })).status, 404);
    const pt = await login("patient", DEMO_PATIENT_EMAIL);
    assert.equal((await call("/records/rec-demo-rx/fulfill", { token: pt, json: {} })).status, 403);
    assert.equal((await call("/records/rec-demo-rx/fulfill", { json: {} })).status, 401);

    // Pharmacy that never looked the patient up.
    const ph = await login("pharmacy", DEMO_PHARMACY_EMAIL);
    let r = await call("/records/rec-demo-rx/fulfill", { token: ph, json: {} });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, "LOOKUP_REQUIRED");
    // A note is not visible to pharmacies at all.
    await lookupStatus(ph);
    r = await call("/records/rec-demo-note/fulfill", { token: ph, json: {} });
    assert.equal(r.status, 404);
    // Unpaid + unverified demo pharmacy.
    const noPlan = await login("pharmacy", DEMO_PHARMACY_NO_PLAN_EMAIL);
    r = await call("/records/rec-demo-rx/fulfill", { token: noPlan, json: {} });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, "PLAN_REQUIRED");
    assert.equal((await records.get("rec-demo-rx"))!.fulfilledAt, null);
  });

  it("fail closed: if the access log can't be written it is NOT marked", async () => {
    const token = await pharmacy();
    resetAccessLogForTests(failingLog(accessLog));
    const r = await call("/records/rec-demo-rx/fulfill", { token, json: {} });
    assert.equal(r.status, 503);
    assert.equal(r.body.code, "ACCESS_LOG_FAILED");
    assert.equal((await records.get("rec-demo-rx"))!.fulfilledAt, null);
    resetAccessLogForTests(accessLog);
    assert.equal((await call("/records/rec-demo-rx/fulfill", { token, json: {} })).status, 200);
  });
});

describe("admin: facility review + verification log", () => {
  it("non-admins can't list or decide", async () => {
    const ph = await login("pharmacy", DEMO_PHARMACY_EMAIL);
    assert.equal((await call("/admin/facilities", { token: ph })).status, 403);
    assert.equal((await call("/admin/facilities")).status, 401);
    assert.equal(
      (await call("/admin/facilities/fac-3/verification", { method: "PATCH", token: doctorToken(), json: { action: "approve", licenseVerifiedUntil: FUTURE_DAY } })).status,
      403
    );
  });

  it("lists pending first with RNC / RM / habilitación; reject needs a reason; every decision is logged first", async () => {
    const admin = adminToken();
    let r = await call("/admin/facilities", { token: admin });
    assert.equal(r.status, 200);
    assert.ok(r.body.length >= 1);
    assert.ok(r.body.every((f: { verificationStatus: string }) => f.verificationStatus === "pending"));
    const fac3 = r.body.find((f: { id: string }) => f.id === "fac-3");
    assert.equal(fac3.rncFormatted, "1-01-00003-3");
    assert.equal(fac3.rncKind, "company");
    assert.equal(fac3.licenseNumber, "FAR-0003");
    assert.equal(fac3.canApprove, true);
    assert.ok(!("passwordHash" in fac3));
    r = await call("/admin/facilities?status=all", { token: admin });
    assert.equal(r.body[0].verificationStatus, "pending");
    assert.ok(r.body.some((f: { verificationStatus: string }) => f.verificationStatus === "verified"));

    r = await call("/admin/facilities/fac-3/verification", { method: "PATCH", token: admin, json: { action: "reject" } });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "NOTE_REQUIRED");
    r = await call("/admin/facilities/fac-3/verification", { method: "PATCH", token: admin, json: { action: "maybe" } });
    assert.equal(r.body.code, "INVALID_ACTION");
    r = await call("/admin/facilities/nope/verification", { method: "PATCH", token: admin, json: { action: "approve", licenseVerifiedUntil: FUTURE_DAY } });
    assert.equal(r.status, 404);
    assert.equal(accessLog.all().length, 0);

    r = await call("/admin/facilities/fac-3/verification", { method: "PATCH", token: admin, json: { action: "reject", note: "Habilitación vencida" } });
    assert.equal(r.status, 200);
    assert.equal(r.body.verificationStatus, "rejected");
    assert.equal(r.body.verificationNote, "Habilitación vencida");
    r = await call("/admin/facilities/fac-3/verification", { method: "PATCH", token: admin, json: { action: "approve", licenseVerifiedUntil: FUTURE_DAY } });
    assert.equal(r.body.verificationStatus, "verified");
    assert.equal(r.body.verificationNote, null);
    assert.deepEqual(
      accessLog.all().map((x) => `${x.actorType}:${x.actorId}:${x.action}:${x.entity}:${x.patientId}`),
      ["admin:admin-test:facility.reject:facility:fac-3:null", "admin:admin-test:facility.verify:facility:fac-3:null"]
    );
  });

  it("can't approve without a habilitación on file (legacy rows)", async () => {
    const f = facilities.find((x) => x.id === "fac-3")!;
    f.licenseNumber = null;
    const r = await call("/admin/facilities/fac-3/verification", { method: "PATCH", token: adminToken(), json: { action: "approve", licenseVerifiedUntil: FUTURE_DAY } });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "MISSING_DOCUMENTS");
    assert.equal(f.verificationStatus, "pending");
  });

  it("fail closed: no log row → no decision", async () => {
    resetAccessLogForTests(failingLog(accessLog));
    let r = await call("/admin/facilities/fac-3/verification", { method: "PATCH", token: adminToken(), json: { action: "approve", licenseVerifiedUntil: FUTURE_DAY } });
    assert.equal(r.status, 503);
    assert.equal(facilities.find((x) => x.id === "fac-3")!.verificationStatus, "pending");
    const d = getDoctor("doc-1")!;
    const before = d.verificationStatus;
    r = await call("/admin/verifications/doc-1", { method: "PATCH", token: adminToken(), json: { action: "reject", note: "Exequátur no encontrado" } });
    assert.equal(r.status, 503);
    assert.equal(d.verificationStatus, before);
  });

  it("doctor exequátur decisions are logged too", async () => {
    const d = getDoctor("doc-1")!;
    const saved = { s: d.verificationStatus, u: d.licenseVerifiedUntil };
    try {
      d.verificationStatus = "pending";
      const r = await call("/admin/verifications/doc-1", { method: "PATCH", token: adminToken(), json: { action: "approve" } });
      assert.equal(r.status, 200);
      assert.deepEqual(accessLog.all().map((x) => `${x.actorType}:${x.action}:${x.entity}`), ["admin:doctor.verify:doctor:doc-1"]);
    } finally {
      d.verificationStatus = saved.s;
      d.licenseVerifiedUntil = saved.u;
    }
  });
});
