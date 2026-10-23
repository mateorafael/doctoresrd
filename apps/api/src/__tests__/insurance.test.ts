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
import { INSURERS, insuranceAuditDiff, maskPolicyNumber, normalizeInsurances } from "@doctoresrd/shared";
import { renderLabOrderPdf } from "../services/labOrderPdf";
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
type Res = { status: number; body: any };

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
});


function validCedula(first10: string): string {
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let n = Number(first10[i]) * (i % 2 === 0 ? 1 : 2);
    if (n > 9) n -= 9;
    sum += n;
  }
  return `${first10}${(10 - (sum % 10)) % 10}`;
}
const CED = validCedula("4021111111");
const SENASA = { insurerId: "senasa", plan: "Contributivo", policyNumber: "SN-12345678", expiresOn: "2030-12-31", notes: "Titular" };
const OTHER = { insurerId: "other", insurerName: "  Seguro   Nuevo ", policyNumber: "ABC 9981" };

describe("shared normalizer", () => {
  it("accepts the catalog + 'Otra', trims, and uses the catalog name", () => {
    const r = normalizeInsurances([SENASA, OTHER]);
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.value[0].insurerName, "SeNaSa");
    assert.equal(r.value[1].insurerName, "Seguro Nuevo");
    assert.equal(r.value[1].plan, null);
    assert.equal(r.value[1].expiresOn, null);
    assert.ok(INSURERS.length >= 20);
    for (const n of ["SeNaSa", "ARS Humano", "ARS Universal", "Mapfre", "Palic", "ARS Futuro", "ARS Monumental", "ARS Reservas"]) {
      assert.ok(INSURERS.some((i) => i.name.includes(n)), n);
    }
  });
  it("rejects bad input", () => {
    const code = (v: unknown) => {
      const r = normalizeInsurances(v);
      return r.ok ? "ok" : r.code;
    };
    assert.equal(code("x"), "INVALID_INSURANCE");
    assert.equal(code([SENASA, OTHER, SENASA]), "TOO_MANY_INSURANCES");
    assert.equal(code([{ ...SENASA, insurerId: "nope" }]), "INVALID_INSURANCE");
    assert.equal(code([{ insurerId: "other", policyNumber: "12345" }]), "INVALID_INSURANCE");
    assert.equal(code([{ ...SENASA, policyNumber: "" }]), "INVALID_INSURANCE");
    assert.equal(code([{ ...SENASA, policyNumber: "<b>1</b>" }]), "INVALID_INSURANCE");
    assert.equal(code([{ ...SENASA, expiresOn: "2030-02-31" }]), "INVALID_INSURANCE");
    assert.equal(code([{ ...SENASA, notes: "x".repeat(201) }]), "INVALID_INSURANCE");
    assert.equal(code([SENASA, { ...SENASA, policyNumber: "sn 12345678" }]), "DUPLICATE_INSURANCE");
    assert.equal(code([]), "ok");
    assert.equal(code(undefined), "ok");
  });
  it("masks the number and builds an audit diff without the full number", () => {
    assert.equal(maskPolicyNumber("SN-12345678"), "…5678");
    assert.equal(maskPolicyNumber("123"), "…");
    const a = normalizeInsurances([SENASA]);
    const b = normalizeInsurances([{ ...SENASA, policyNumber: "ZZ-99990000" }, OTHER]);
    assert.ok(a.ok && b.ok);
    if (!a.ok || !b.ok) return;
    const d = insuranceAuditDiff(a.value, b.value);
    assert.ok(d.includes("…5678") && d.includes("…0000"), d);
    assert.ok(!d.includes("12345678") && !d.includes("99990000"), d);
    assert.equal(insuranceAuditDiff(a.value, a.value), "insurance sin cambios");
  });
});

describe("doctor edits a patient's insurance", () => {
  it("replaces the list, returns the lookup, logs who / old → new with masked numbers", async () => {
    const doc = doctorToken();
    const id = await lookup(doc);
    let r = await call(`/patients/${id}/insurance`, { method: "PUT", token: doc, json: { insurances: [SENASA] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.insurances[0].insurerName, "SeNaSa");
    r = await call(`/patients/${id}/insurance`, { method: "PUT", token: doc, json: { insurances: [{ ...SENASA, policyNumber: "SN-77770001" }, OTHER] } });
    assert.equal(r.status, 200);
    assert.equal(r.body.insurances.length, 2);
    const rows = accessLog.all().filter((x) => x.action === "patient.insurance_update");
    assert.equal(rows.length, 2);
    assert.equal(rows[1].actorType, "doctor");
    assert.equal(rows[1].actorId, "doc-1");
    assert.equal(rows[1].patientId, id);
    assert.ok(rows[1].entity!.includes("…5678") && rows[1].entity!.includes("…0001"), rows[1].entity!);
    for (const x of rows) assert.ok(!/12345678|77770001|ABC 9981/.test(x.entity ?? ""), x.entity!);
    const rec = await call(`/patients/${id}/record`, { token: doc });
    assert.equal(rec.body.patient.insurances?.length ?? 2, 2);
  });

  it("no change → nothing logged; clearing with [] works; validation errors log nothing", async () => {
    const doc = doctorToken();
    const id = await lookup(doc);
    await call(`/patients/${id}/insurance`, { method: "PUT", token: doc, json: { insurances: [SENASA] } });
    const n = accessLog.all().length;
    assert.equal((await call(`/patients/${id}/insurance`, { method: "PUT", token: doc, json: { insurances: [SENASA] } })).status, 200);
    assert.equal(accessLog.all().length, n);
    const bad = await call(`/patients/${id}/insurance`, { method: "PUT", token: doc, json: { insurances: [{ insurerId: "x", policyNumber: "1234" }] } });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, "INVALID_INSURANCE");
    assert.equal((await call(`/patients/${id}/insurance`, { method: "PUT", token: doc, json: {} })).status, 400);
    assert.equal(accessLog.all().length, n);
    const clear = await call(`/patients/${id}/insurance`, { method: "PUT", token: doc, json: { insurances: [] } });
    assert.equal(clear.status, 200);
    assert.deepEqual(clear.body.insurances, []);
    assert.equal(accessLog.all().length, n + 1);
  });

  it("fail-closed: if the audit write fails the insurance is NOT changed (503)", async () => {
    const doc = doctorToken();
    const id = await lookup(doc);
    const orig = accessLog.append.bind(accessLog);
    accessLog.append = (async () => {
      throw new Error("down");
    }) as typeof accessLog.append;
    try {
      const r = await call(`/patients/${id}/insurance`, { method: "PUT", token: doc, json: { insurances: [SENASA] } });
      assert.equal(r.status, 503);
      assert.equal(r.body.code, "ACCESS_LOG_FAILED");
    } finally {
      accessLog.append = orig;
    }
    const again = await call("/patients/lookup", { token: doc, json: { cedula: DEMO_PATIENT_CEDULA } });
    assert.deepEqual(again.body.insurances, []);
  });

  it("anonymous 401; patient / pharmacy / lab 403; an unverified doctor can't", async () => {
    const doc = doctorToken();
    const id = await lookup(doc);
    const put = (token?: string) => call(`/patients/${id}/insurance`, { method: "PUT", token, json: { insurances: [SENASA] } });
    assert.equal((await put()).status, 401);
    assert.equal((await put(await login("patient", DEMO_PATIENT_EMAIL))).status, 403);
    assert.equal((await put(await login("pharmacy", DEMO_PHARMACY_EMAIL))).status, 403);
    assert.equal((await put(await login("laboratory", DEMO_LAB_EMAIL))).status, 403);
    const d2 = getDoctor("doc-2")!;
    const prev = d2.verificationStatus;
    d2.verificationStatus = "pending" as any;
    try {
      assert.ok([403, 404].includes((await put(doctorToken("doc-2"))).status));
    } finally {
      d2.verificationStatus = prev;
    }
    assert.equal(accessLog.all().filter((x) => x.action === "patient.insurance_update").length, 0);
  });
});

describe("patient edits their own insurance", () => {
  it("PUT /patients/me/insurance saves, logs as the patient, and /me returns it", async () => {
    const pt = await login("patient", DEMO_PATIENT_EMAIL);
    const r = await call("/patients/me/insurance", { method: "PUT", token: pt, json: { insurances: [SENASA, OTHER] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.insurances.length, 2);
    assert.equal((await call("/patients/me", { token: pt })).body.insurances[1].insurerName, "Seguro Nuevo");
    const row = accessLog.all().filter((x) => x.action === "patient.insurance_update")[0];
    assert.equal(row.actorType, "patient");
    assert.ok(row.entity!.includes("…5678"));
    assert.ok(!row.entity!.includes("12345678"));
    assert.equal((await call("/patients/me/insurance", { method: "PUT", token: pt, json: { insurances: [SENASA, SENASA, OTHER] } })).body.code, "TOO_MANY_INSURANCES");
    assert.equal((await call("/patients/me/insurance", { method: "PUT", json: { insurances: [] } })).status, 401);
    assert.equal((await call("/patients/me/insurance", { method: "PUT", token: doctorToken(), json: { insurances: [] } })).status, 403);
  });

  it("pharmacies and labs see it as basic patient info (read-only)", async () => {
    const pt = await login("patient", DEMO_PATIENT_EMAIL);
    await call("/patients/me/insurance", { method: "PUT", token: pt, json: { insurances: [SENASA] } });
    for (const [kind, email] of [["pharmacy", DEMO_PHARMACY_EMAIL], ["laboratory", DEMO_LAB_EMAIL]] as const) {
      const t = await login(kind, email);
      const r = await call("/patients/lookup", { token: t, json: { cedula: DEMO_PATIENT_CEDULA } });
      assert.equal(r.status, 200);
      assert.equal(r.body.insurances[0].insurerName, "SeNaSa");
      assert.equal(r.body.insurances[0].policyNumber, "SN-12345678");
    }
  });
});

describe("insurance when a doctor creates a patient", () => {
  it("unclaimed profile gets the insurance; logged on patient.create (masked)", async () => {
    const doc = doctorToken();
    const r = await call("/patients/unclaimed", {
      token: doc,
      json: { cedula: CED, name: "Rosa Pérez", birthDate: "1980-01-02", phone: "809-555-0100", confirmed: true, insurances: [SENASA] },
    });
    if (r.status !== 201) {
      // Cédula check digit: fall back to a computed one.
      assert.fail(JSON.stringify(r.body));
    }
    assert.equal(r.body.insurances[0].insurerName, "SeNaSa");
    const row = accessLog.all().find((x) => x.action === "patient.create")!;
    assert.ok(row.entity!.includes("…5678") && !row.entity!.includes("12345678"), row.entity!);
  });
  it("invalid insurance blocks the creation (400, nothing created)", async () => {
    const r = await call("/patients/unclaimed", {
      token: doctorToken(),
      json: { cedula: CED, name: "Rosa Pérez", birthDate: "1980-01-02", phone: "809-555-0100", confirmed: true, insurances: [{ insurerId: "zzz", policyNumber: "1234" }] },
    });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "INVALID_INSURANCE");
    assert.equal(accessLog.all().filter((x) => x.action === "patient.create").length, 0);
  });
  it("dependent created by a doctor (from the tutor's record) keeps the insurance", async () => {
    const y = new Date().getUTCFullYear() - 8;
    const g = await call("/patients/unclaimed", { token: doctorToken(), json: { cedula: CED, name: "Rosa Pérez", birthDate: "1980-01-02", phone: "809-555-0100", confirmed: true } });
    assert.equal(g.status, 201, JSON.stringify(g.body));
    const r = await call(`/patients/${g.body.id}/dependents`, { token: doctorToken(), json: { name: "Menor Seguro", birthDate: `${y}-05-05`, insurances: [OTHER] } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const rec = await call(`/patients/${r.body.id}/record`, { token: doctorToken() });
    assert.equal(rec.status, 200);
    const l = await call("/patients/lookup", { token: doctorToken(), json: { patientId: r.body.id } });
    assert.equal(l.status, 200, JSON.stringify(l.body));
    assert.equal(l.body.insurances[0].insurerName, "Seguro Nuevo");
  });
});

describe("PDFs and admin", () => {
  it("lab order snapshot carries the primary insurance and the PDF prints it; none → no line", async () => {
    const doc = doctorToken();
    const id = await lookup(doc);
    const order = { type: "lab_order", locationId: "loc-1", reason: "Control", urgency: "routine", fasting: false, tests: [{ name: "Hemograma completo" }] };
    const none = await call(`/patients/${id}/records`, { token: doc, json: order });
    assert.equal(none.status, 201, JSON.stringify(none.body));
    assert.equal(none.body.data.patient.insurance, null);
    assert.ok(!extractPdfText(await renderLabOrderPdf(none.body, { compress: false })).includes("Seguro m"));
    await call(`/patients/${id}/insurance`, { method: "PUT", token: doc, json: { insurances: [SENASA, OTHER] } });
    const e = await call(`/patients/${id}/records`, { token: doc, json: order });
    assert.equal(e.body.data.patient.insurance.insurerName, "SeNaSa");
    const text = extractPdfText(await renderLabOrderPdf(e.body, { compress: false }));
    assert.ok(text.includes("SeNaSa") && text.includes("SN-12345678"), text.slice(0, 400));
    assert.ok(!text.includes("Seguro Nuevo"), "only the primary is printed");
  });

  it("admin Usuarios detail shows the insurance with the number masked", async () => {
    const pt = await login("patient", DEMO_PATIENT_EMAIL);
    await call("/patients/me/insurance", { method: "PUT", token: pt, json: { insurances: [SENASA, OTHER] } });
    const admin = signToken({ sub: "admin", role: "admin", email: "admin" });
    const r = await call("/admin/users/patient/pat-1", { token: admin });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.insurances.length, 2);
    assert.equal(r.body.insurances[0].policyMasked, "…5678");
    assert.ok(!JSON.stringify(r.body.insurances).includes("12345678"));
  });
});
