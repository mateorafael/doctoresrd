/**
 * EMR phase 4 follow-ups:
 *  - correcting a DISPENSED prescription voids it ("Anulada"), the correction is
 *    dispensable, the dispensing pharmacy gets an in-app alert (+ email when mail
 *    is configured) and everything is logged, fail-closed;
 *  - facilities are emailed the admin's decision (with the reason / expiry);
 *  - the habilitación verification expires (licenseVerifiedUntil) until renewed.
 */
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import type { Server } from "node:http";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import {
  facilityLicenseUntilFromDay,
  isDispensable,
  isFacilityLicenseExpired,
  isFacilityVerificationCurrent,
  isVoidedPrescription,
} from "@doctoresrd/shared";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import {
  DEMO_LAB_EMAIL,
  DEMO_PATIENT_CEDULA,
  DEMO_PATIENT_EMAIL,
  DEMO_PHARMACY_EMAIL,
  getFacility,
  resetAccountsForTests,
} from "../data/accountStore";
import { MemoryAccessLogRepository, resetAccessLogForTests, type AccessLogRepository } from "../data/accessLog";
import { MemoryRecordRepository, resetRecordStoreForTests } from "../data/recordStore";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { resetLoginFailEventsForTests } from "../routes/auth";
import { extractPdfText } from "../services/prescriptionPdf";
import { resetMailHttpClient, setMailHttpClient } from "../services/mail";

const DEMO_PASSWORD = "password123";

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


type SentMail = { to: string[]; subject: string; text: string };
let sent: SentMail[] = [];
const savedEnv = { key: process.env.RESEND_API_KEY, from: process.env.MAIL_FROM };

function withMail(): void {
  sent = [];
  process.env.RESEND_API_KEY = "re_test_only";
  process.env.MAIL_FROM = "DoctoresRD <no-reply@example.com>";
  setMailHttpClient({
    fetch: (async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ id: `m-${sent.length}` }), { status: 200 });
    }) as unknown as typeof fetch,
  });
}

afterEach(() => {
  resetMailHttpClient();
  if (savedEnv.key === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = savedEnv.key;
  if (savedEnv.from === undefined) delete process.env.MAIL_FROM;
  else process.env.MAIL_FROM = savedEnv.from;
});

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
}

async function dispenseDemoRx(): Promise<string> {
  const ph = await login("pharmacy", DEMO_PHARMACY_EMAIL);
  assert.equal((await lookupStatus(ph)).status, 200);
  const r = await call("/records/rec-demo-rx/fulfill", { token: ph, json: {} });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return ph;
}

describe("correcting a dispensed prescription voids it (Anulada)", () => {
  it("allowed; the original is Anulada (UI data + PDF), the correction is dispensable; all logged", async () => {
    const ph = await dispenseDemoRx();
    const doc = doctorToken();
    await lookupStatus(doc);
    const fix = await call("/patients/pat-1/records", { token: doc, json: { ...RX, amendsEntryId: "rec-demo-rx" } });
    assert.equal(fix.status, 201, JSON.stringify(fix.body));
    assert.equal(fix.body.amendsEntryId, "rec-demo-rx");
    assert.equal(fix.body.voidAlert, undefined, "the alert is not part of the entry");

    const orig = (await records.get("rec-demo-rx"))!;
    assert.ok(orig.fulfilledAt, "the original stays dispensed (append-only)");
    assert.deepEqual(orig.amendedByEntryIds, [fix.body.id]);
    assert.equal(isVoidedPrescription(orig), true);
    const correction = (await records.get(fix.body.id))!;
    assert.equal(isDispensable(correction), true);
    assert.equal(isVoidedPrescription(correction), false);

    // Logged: record.add for the correction + prescription.void for the original (doctor).
    const docRows = accessLog.all().filter((x) => x.actorType === "doctor");
    assert.ok(docRows.some((x) => x.action === "record.add" && x.entity === `record:${fix.body.id}`));
    const voidRow = docRows.find((x) => x.action === "prescription.void")!;
    assert.equal(voidRow.entity, "record:rec-demo-rx");
    assert.equal(voidRow.patientId, "pat-1");

    // The PDF of the original says ANULADA; the correction's PDF says what it corrects.
    const pdf = await call("/records/rec-demo-rx/pdf", { token: doc });
    assert.equal(pdf.status, 200);
    const txt = pdfText(pdf.bytes);
    assert.match(txt, /ANULADA/);
    assert.match(txt, /corrigi. esta receta despu.s de despacharse/);
    assert.match(txt, /No despachar esta\./);

    // The original can't be dispensed again; the correction can (once).
    let r = await call("/records/rec-demo-rx/fulfill", { token: ph, json: {} });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, "ALREADY_DISPENSED");
    r = await call(`/records/${fix.body.id}/fulfill`, { token: ph, json: {} });
    assert.equal(r.status, 200);
  });

  it("the dispensing pharmacy gets an in-app alert (name + masked cédula), marks it read once (logged)", async () => {
    const ph = await dispenseDemoRx();
    const doc = doctorToken();
    await lookupStatus(doc);
    let r = await call("/facilities/me/alerts", { token: ph });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, []);
    const fix = await call("/patients/pat-1/records", { token: doc, json: { ...RX, amendsEntryId: "rec-demo-rx" } });
    assert.equal(fix.status, 201);

    r = await call("/facilities/me/alerts", { token: ph });
    assert.equal(r.body.length, 1);
    const a = r.body[0];
    assert.equal(a.kind, "prescription_voided");
    assert.equal(a.facilityId, "fac-1");
    assert.equal(a.patientName, "Juan Pérez");
    assert.equal(a.patientCedulaMasked.includes("1234567"), false, "cédula masked");
    assert.equal(a.entryId, "rec-demo-rx");
    assert.equal(a.correctionEntryId, fix.body.id);
    assert.equal(a.originalTitle, "Metformina 500 mg");
    assert.equal(a.correctionTitle, "Amoxicilina 500 mg");
    assert.equal(a.doctorName, "Dra. María Fernández");
    assert.ok(a.dispensedAt);
    assert.equal(a.readAt, null);

    // Other accounts don't see it / can't mark it.
    const lab = await login("laboratory", DEMO_LAB_EMAIL);
    assert.deepEqual((await call("/facilities/me/alerts", { token: lab })).body, []);
    assert.equal((await call(`/facilities/me/alerts/${a.id}/read`, { token: lab, json: {} })).status, 404);
    assert.equal((await call("/facilities/me/alerts", { token: doc })).status, 403);
    assert.equal((await call("/facilities/me/alerts")).status, 401);

    r = await call(`/facilities/me/alerts/${a.id}/read`, { token: ph, json: {} });
    assert.equal(r.status, 200);
    assert.ok(r.body.readAt);
    r = await call(`/facilities/me/alerts/${a.id}/read`, { token: ph, json: {} });
    assert.equal(r.status, 200);
    const reads = accessLog.all().filter((x) => x.action === "facility.alert_read");
    assert.equal(reads.length, 1, "logged once");
    assert.equal(reads[0]!.entity, `alert:${a.id}`);
    assert.equal(reads[0]!.actorId, "fac-1");
  });

  it("correcting a NOT dispensed prescription creates no alert and no void row", async () => {
    const doc = doctorToken();
    await lookupStatus(doc);
    const fix = await call("/patients/pat-1/records", { token: doc, json: { ...RX, amendsEntryId: "rec-demo-rx" } });
    assert.equal(fix.status, 201);
    assert.equal(accessLog.all().filter((x) => x.action === "prescription.void").length, 0);
    const ph = await login("pharmacy", DEMO_PHARMACY_EMAIL);
    assert.deepEqual((await call("/facilities/me/alerts", { token: ph })).body, []);
  });

  it("fail closed: if the access log can't be written, no correction and no alert", async () => {
    const ph = await dispenseDemoRx();
    const doc = doctorToken();
    await lookupStatus(doc);
    const before = records.count();
    resetAccessLogForTests(failingLog(accessLog));
    const r = await call("/patients/pat-1/records", { token: doc, json: { ...RX, amendsEntryId: "rec-demo-rx" } });
    assert.equal(r.status, 503);
    resetAccessLogForTests(accessLog);
    assert.equal(records.count(), before);
    assert.deepEqual((await call("/facilities/me/alerts", { token: ph })).body, []);
    assert.equal(isVoidedPrescription((await records.get("rec-demo-rx"))!), false);
  });

  it("fail closed: if only the void row can't be written, nothing is saved", async () => {
    await dispenseDemoRx();
    const doc = doctorToken();
    await lookupStatus(doc);
    const before = records.count();
    let n = 0;
    resetAccessLogForTests({
      ...failingLog(accessLog),
      async append(input) {
        n += 1;
        if (input.action === "prescription.void") throw new Error("db down");
        return accessLog.append(input);
      },
    });
    const r = await call("/patients/pat-1/records", { token: doc, json: { ...RX, amendsEntryId: "rec-demo-rx" } });
    resetAccessLogForTests(accessLog);
    assert.equal(r.status, 503);
    assert.ok(n >= 2);
    assert.equal(records.count(), before);
  });

  it("emails the pharmacy (no patient data) when mail is configured; works without mail too", async () => {
    withMail();
    await dispenseDemoRx();
    const doc = doctorToken();
    await lookupStatus(doc);
    const fix = await call("/patients/pat-1/records", { token: doc, json: { ...RX, amendsEntryId: "rec-demo-rx" } });
    assert.equal(fix.status, 201);
    await settle();
    const mail = sent.find((m) => m.subject.includes("anulada"))!;
    assert.ok(mail, "voided-receta email sent");
    assert.deepEqual(mail.to, [DEMO_PHARMACY_EMAIL]);
    assert.ok(!mail.text.includes("Juan"), "no patient name in the email");
    assert.ok(!mail.text.includes(DEMO_PATIENT_CEDULA));
    assert.match(mail.text, /\/farmacia/);
  });
});

describe("facility emails on admin approval / rejection", () => {
  it("rejection email carries the reason; approval email the expiry date", async () => {
    withMail();
    const admin = adminToken();
    let r = await call("/admin/facilities/fac-3/verification", { method: "PATCH", token: admin, json: { action: "reject", note: "RNC inactivo en la DGII" } });
    assert.equal(r.status, 200);
    await settle();
    let mail = sent.pop()!;
    assert.deepEqual(mail.to, ["farmacia.sinplan@example.com"]);
    assert.match(mail.subject, /no fue aprobada/);
    assert.match(mail.text, /Nota del equipo de DoctoresRD: RNC inactivo en la DGII/);
    assert.match(mail.text, /Motivos comunes:/);

    r = await call("/admin/facilities/fac-3/verification", { method: "PATCH", token: admin, json: { action: "approve", licenseVerifiedUntil: "2027-03-31" } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await settle();
    mail = sent.pop()!;
    assert.match(mail.subject, /verificada/);
    assert.match(mail.text, /vence el .*31 de marzo de 2027/);
  });

  it("without mail configured the decision still works (email skipped)", async () => {
    delete process.env.RESEND_API_KEY;
    delete process.env.MAIL_FROM;
    const r = await call("/admin/facilities/fac-3/verification", { method: "PATCH", token: adminToken(), json: { action: "reject", note: "Falta habilitación" } });
    assert.equal(r.status, 200);
  });
});

describe("habilitación verification expiry (licenseVerifiedUntil)", () => {
  const FUTURE = new Date(Date.now() + 200 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  it("shared helpers: end of the chosen DR day; expired / current", () => {
    assert.equal(facilityLicenseUntilFromDay("2027-03-31"), "2027-04-01T03:59:59.999Z");
    assert.equal(facilityLicenseUntilFromDay("2027-02-30"), null);
    assert.equal(facilityLicenseUntilFromDay("31/03/2027"), null);
    assert.equal(facilityLicenseUntilFromDay(undefined), null);
    const now = new Date("2027-04-01T03:00:00.000Z"); // 31 Mar, 11 p. m. in Santo Domingo
    const f = { verificationStatus: "verified", licenseVerifiedUntil: "2027-04-01T03:59:59.999Z" };
    assert.equal(isFacilityVerificationCurrent(f, now), true);
    assert.equal(isFacilityLicenseExpired(f, new Date("2027-04-01T04:00:00.000Z")), true);
    assert.equal(isFacilityVerificationCurrent({ verificationStatus: "verified", licenseVerifiedUntil: null }, now), true, "legacy: no expiry");
    assert.equal(isFacilityLicenseExpired({ verificationStatus: "pending", licenseVerifiedUntil: "2000-01-01T00:00:00.000Z" }, now), false);
  });

  it("approve needs a valid future expiry (max 5 years) and stores it", async () => {
    const admin = adminToken();
    const url = "/admin/facilities/fac-3/verification";
    for (const bad of [undefined, "", "2020-01-01", "2099-01-01", "mañana"]) {
      const r = await call(url, { method: "PATCH", token: admin, json: { action: "approve", licenseVerifiedUntil: bad } });
      assert.equal(r.status, 400, String(bad));
      assert.equal(r.body.code, "INVALID_LICENSE_EXPIRY");
    }
    assert.equal(getFacility("fac-3")!.verificationStatus, "pending");
    const r = await call(url, { method: "PATCH", token: admin, json: { action: "approve", licenseVerifiedUntil: FUTURE } });
    assert.equal(r.status, 200);
    assert.equal(r.body.licenseVerifiedUntil, facilityLicenseUntilFromDay(FUTURE));
    assert.equal(r.body.licenseExpired, false);
    // A rejection clears it.
    await call(url, { method: "PATCH", token: admin, json: { action: "reject", note: "Revocada" } });
    assert.equal(getFacility("fac-3")!.licenseVerifiedUntil, null);
  });

  it("expired = no Buscar Paciente / record access until the admin renews it; shown to the facility and the admin", async () => {
    const ph = await login("pharmacy", DEMO_PHARMACY_EMAIL);
    let me = await call("/facilities/me", { token: ph });
    assert.ok(me.body.licenseVerifiedUntil);
    assert.equal(me.body.licenseExpired, false);
    assert.equal(me.body.billing.canLookupPatients, true);
    assert.equal((await lookupStatus(ph)).status, 200);

    getFacility("fac-1")!.licenseVerifiedUntil = "2026-01-01T03:59:59.999Z";
    const s = await lookupStatus(ph);
    assert.equal(s.status, 403);
    assert.equal(s.code, "VERIFICATION_EXPIRED");
    const rec = await call("/patients/pat-1/record", { token: ph });
    assert.equal(rec.status, 403);
    assert.equal(rec.body.code, "VERIFICATION_EXPIRED");
    me = await call("/facilities/me", { token: ph });
    assert.equal(me.body.licenseExpired, true);
    assert.equal(me.body.billing.verified, false);
    assert.equal(me.body.billing.licenseExpired, true);
    assert.equal(me.body.billing.canLookupPatients, false);
    // Alerts stay readable (they need to reach the patient).
    assert.equal((await call("/facilities/me/alerts", { token: ph })).status, 200);

    const admin = adminToken();
    const list = await call("/admin/facilities?status=expired", { token: admin });
    assert.deepEqual(list.body.map((f: { id: string }) => f.id), ["fac-1"]);
    assert.equal(list.body[0].licenseExpired, true);

    // Renew: approve again with a new date.
    const r = await call("/admin/facilities/fac-1/verification", { method: "PATCH", token: admin, json: { action: "approve", licenseVerifiedUntil: FUTURE } });
    assert.equal(r.status, 200);
    assert.equal((await lookupStatus(ph)).status, 200);
    assert.deepEqual((await call("/admin/facilities?status=expired", { token: admin })).body, []);
  });

  it("editing the habilitación sends it back to review and clears the expiry", async () => {
    const ph = await login("pharmacy", DEMO_PHARMACY_EMAIL);
    const r = await call("/facilities/me", { method: "PATCH", token: ph, json: { licenseNumber: "FAR-NUEVA-2027" } });
    assert.equal(r.status, 200);
    assert.equal(r.body.verificationStatus, "pending");
    assert.equal(r.body.licenseVerifiedUntil, null);
  });
});
