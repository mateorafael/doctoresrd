/**
 * EMR phase 1: patient / pharmacy / laboratory accounts, role-based access,
 * Buscar Paciente (cédula lookup + access log), facility billing, reviews by
 * logged-in patients, and "patients never leak into public routes".
 */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  formatCedula,
  maskCedula,
  normalizeCedula,
  parseBirthDate,
  ageFromBirthDate,
  RECORD_PERMISSIONS,
} from "@doctoresrd/shared";
import { createApp } from "../app";
import { signToken, verifyToken } from "../middleware/auth";
import {
  DEMO_LAB_EMAIL,
  DEMO_PATIENT_CEDULA,
  DEMO_PATIENT_EMAIL,
  DEMO_PHARMACY_EMAIL,
  DEMO_PHARMACY_NO_PLAN_EMAIL,
  facilities,
  getPatient,
  patients,
  resetAccountsForTests,
} from "../data/accountStore";
import { MemoryAccessLogRepository, resetAccessLogForTests } from "../data/accessLog";
import { reviews } from "../data/fake";
import { resetAllRateLimitsForTests } from "../services/rateLimit";
import { resetLoginFailEventsForTests } from "../routes/auth";
import { LOOKUPS_PER_ACCOUNT } from "../routes/patientLookup";
import { STRIPE_PRICE_SPECS, handleStripeWebhook } from "../services/billing";
import { buildFacilityCheckoutParams, facilityPlanAmountDop } from "../services/facilityBilling";
import { setMediaStore, type MediaStore } from "../services/media";
import { TABLES, applySnapshot, buildCollectContext, type DbSnapshot, type Row } from "../data/persistence/tables";

const PASSWORD = "Contraseña-Segura-2026";
const DEMO_PASSWORD = "password123";
const TINY_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

let server: Server;
let base = "";
let accessLog: MemoryAccessLogRepository;

before(async () => {
  const app = createApp();
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  base = `http://127.0.0.1:${addr.port}`;
  const saved: string[] = [];
  const memStore: MediaStore = {
    storage: "disk",
    async save(input) {
      saved.push(input.ownerType ?? "doctor");
      return { id: "x", url: `${input.baseUrl}/uploads/test-${input.ownerType}-${saved.length}.png` };
    },
    async get() {
      return null;
    },
  };
  setMediaStore(memStore);
});

after(async () => {
  setMediaStore(null);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  resetAllRateLimitsForTests();
  resetLoginFailEventsForTests();
  resetAccountsForTests();
  accessLog = resetAccessLogForTests() as MemoryAccessLogRepository;
});

async function call(path: string, init: RequestInit & { token?: string; ip?: string; json?: unknown } = {}) {
  const { token, ip, json, ...rest } = init;
  const res = await fetch(`${base}${path}`, {
    ...rest,
    ...(json !== undefined ? { method: rest.method ?? "POST", body: JSON.stringify(json) } : {}),
    headers: {
      ...(json !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(ip ? { "X-Forwarded-For": ip } : {}),
      "User-Agent": "emr-test",
    },
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* not json */
  }
  return { status: res.status, body, text };
}

async function login(kind: "patient" | "pharmacy" | "laboratory", email: string, password = DEMO_PASSWORD): Promise<string> {
  const r = await call(`/auth/${kind}/login`, { json: { email, password } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.token as string;
}

const doctorToken = (id = "doc-1") => signToken({ sub: id, role: "doctor", email: `${id}@example.com` });

/* ------------------------------------------------------------------ */

describe("cédula helpers", () => {
  it("normalizes ###-#######-# and 11 digits, rejects anything else", () => {
    assert.equal(normalizeCedula("001-1234567-8"), "00112345678");
    assert.equal(normalizeCedula("00112345678"), "00112345678");
    assert.equal(normalizeCedula(" 001 1234567 8 "), "00112345678");
    for (const bad of ["", "001-123456-8", "001123456789", "abc-1234567-8", "00000000000", null, undefined, {}]) {
      assert.equal(normalizeCedula(bad), null, String(bad));
    }
    assert.equal(formatCedula("00112345678"), "001-1234567-8");
    assert.equal(maskCedula("00112345678"), "***-****567-8");
    assert.ok(!maskCedula("00112345678").includes("0011234"));
  });

  it("birth date and age", () => {
    assert.equal(parseBirthDate("1990-05-10"), "1990-05-10");
    assert.equal(parseBirthDate("1990-02-30"), "invalid");
    assert.equal(parseBirthDate("2999-01-01"), "invalid");
    assert.equal(parseBirthDate(""), null);
    assert.equal(ageFromBirthDate("1990-05-10", new Date("2026-05-09T12:00:00Z")), 35);
    assert.equal(ageFromBirthDate("1990-05-10", new Date("2026-05-10T12:00:00Z")), 36);
  });

  it("record permission matrix: labs only add lab results, nobody edits", () => {
    assert.deepEqual(RECORD_PERMISSIONS.laboratory.add, ["lab_result"]);
    assert.equal(RECORD_PERMISSIONS.pharmacy.add.length, 0);
    assert.equal(RECORD_PERMISSIONS.patient.add.length, 0);
    assert.equal(RECORD_PERMISSIONS.pharmacy.fulfillPrescriptions, true);
    assert.ok(RECORD_PERMISSIONS.doctor.add.includes("lab_result"));
  });
});

describe("patient accounts", () => {
  it("sign-up requires email AND a valid cédula; stores it normalized and unique", async () => {
    const base = { email: "nuevo@example.com", password: PASSWORD, name: "Pedro Nuevo" };
    let r = await call("/auth/patient/register", { json: { acceptTerms: true, ...base }, ip: "192.0.2.1" });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "INVALID_CEDULA");
    r = await call("/auth/patient/register", { json: { acceptTerms: true, ...base, cedula: "123-456" }, ip: "192.0.2.2" });
    assert.equal(r.body.code, "INVALID_CEDULA");
    r = await call("/auth/patient/register", { json: { acceptTerms: true, ...base, email: "", cedula: "402-1111111-1" }, ip: "192.0.2.3" });
    assert.equal(r.status, 400);
    r = await call("/auth/patient/register", { json: { acceptTerms: true, ...base, password: "corta", cedula: "402-1111111-1" }, ip: "192.0.2.4" });
    assert.equal(r.body.code, "WEAK_PASSWORD");

    r = await call("/auth/patient/register", { json: { acceptTerms: true, ...base, cedula: "402-1111111-1", birthDate: "1985-01-02" }, ip: "192.0.2.5" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.role, "patient");
    assert.equal(r.body.patient.cedula, "402-1111111-1");
    assert.equal(r.body.patient.passwordHash, undefined);
    assert.equal(verifyToken(r.body.token).role, "patient");
    const stored = patients.find((p) => p.email === "nuevo@example.com")!;
    assert.equal(stored.cedula, "40211111111");

    // Same cédula written differently → taken. Same email → taken.
    r = await call("/auth/patient/register", { json: { acceptTerms: true, ...base, email: "otro@example.com", cedula: "40211111111" }, ip: "192.0.2.6" });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, "CEDULA_TAKEN");
    r = await call("/auth/patient/register", { json: { acceptTerms: true, ...base, cedula: "402-2222222-2" }, ip: "192.0.2.7" });
    assert.equal(r.body.code, "EMAIL_TAKEN");
  });

  it("login, /patients/me, may change only photo and phone", async () => {
    const token = await login("patient", DEMO_PATIENT_EMAIL);
    let r = await call("/patients/me", { token });
    assert.equal(r.status, 200);
    assert.equal(r.body.email, DEMO_PATIENT_EMAIL);
    assert.ok(!("passwordHash" in r.body));

    r = await call("/patients/me", { token, method: "PATCH", json: { name: "Otro Nombre" } });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, "FIELD_NOT_EDITABLE");
    r = await call("/patients/me", { token, method: "PATCH", json: { cedula: "40299999999" } });
    assert.equal(r.status, 403);
    r = await call("/patients/me", { token, method: "PATCH", json: { phone: "809-555-9999" } });
    assert.equal(r.status, 200);
    assert.equal(r.body.phone, "809-555-9999");

    r = await call("/patients/me/photo", { token, json: { dataBase64: TINY_PNG } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(r.body.photoUrl, /test-patient/);
    assert.equal(getPatient("pat-1")!.photoUrl, r.body.photoUrl);
  });

  it("wrong password → 401, then lockout like doctors", async () => {
    for (let i = 0; i < 10; i++) {
      const r = await call("/auth/patient/login", { json: { email: DEMO_PATIENT_EMAIL, password: "mala-clave" }, ip: `10.0.0.${i}` });
      assert.equal(r.status, 401);
    }
    const r = await call("/auth/patient/login", { json: { email: DEMO_PATIENT_EMAIL, password: DEMO_PASSWORD }, ip: "10.0.1.1" });
    assert.equal(r.status, 429);
  });

  it("patient tokens can't use doctor or facility routes", async () => {
    const token = await login("patient", DEMO_PATIENT_EMAIL);
    assert.equal((await call("/doctors/me", { token })).status, 403);
    assert.equal((await call("/facilities/me", { token })).status, 403);
    assert.equal((await call("/admin/doctors", { token })).status, 403);
  });
});

describe("pharmacy and laboratory accounts", () => {
  it("pharmacy sign-up / login / me (subscription status shown)", async () => {
    let r = await call("/auth/pharmacy/register", {
      json: { acceptTerms: true, email: "sucursal1@farma.do", password: PASSWORD, name: "Farma Uno — Piantini", address: "Calle 1", phone: "809-555-1000", rnc: "101-12345-6", licenseNumber: "LIC-9" },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.role, "pharmacy");
    assert.equal(r.body.facility.subscriptionStatus, "none");
    assert.equal(r.body.facility.verificationStatus, "pending");
    assert.equal(r.body.facility.rnc, "101123456");
    const token = r.body.token;
    r = await call("/facilities/me", { token });
    assert.equal(r.status, 200);
    assert.equal(r.body.billing.planAmountDop, 2000);
    assert.equal(r.body.billing.canLookupPatients, false);
    assert.ok(!("passwordHash" in r.body));

    // Same email may open a lab account (different type), not a 2nd pharmacy.
    r = await call("/auth/pharmacy/register", {
      json: { acceptTerms: true, email: "sucursal1@farma.do", password: PASSWORD, name: "X", address: "Y", phone: "809-555-1000", rnc: "101123456", licenseNumber: "LIC-9" },
    });
    assert.equal(r.status, 409);
    r = await call("/auth/laboratory/register", {
      json: { acceptTerms: true, email: "sucursal1@farma.do", password: PASSWORD, name: "Lab", address: "Y", phone: "809-555-1000", rnc: "00112345678", licenseNumber: "LAB-9" },
    });
    assert.equal(r.status, 201);
    assert.equal(r.body.role, "laboratory");
  });

  it("a pharmacy login doesn't open a lab account with the same email", async () => {
    const r = await call("/auth/laboratory/login", { json: { email: DEMO_PHARMACY_EMAIL, password: DEMO_PASSWORD } });
    assert.equal(r.status, 401);
  });

  it("facility plan: fake checkout activates it, RD$2,000/month per location", async () => {
    const token = await login("pharmacy", DEMO_PHARMACY_NO_PLAN_EMAIL);
    let r = await call("/facilities/me/billing/checkout", { token, json: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.mode, "fake");
    assert.equal(r.body.status.subscriptionStatus, "active");
    // Paying is not enough: this branch is still waiting for admin verification.
    assert.equal(r.body.status.verified, false);
    assert.equal(r.body.status.canLookupPatients, false);
    r = await call("/facilities/me/billing/checkout", { token, json: {} });
    assert.equal(r.status, 409);
    r = await call("/facilities/me/billing/cancel", { token, json: {} });
    assert.equal(r.status, 200);
    assert.equal(r.body.subscriptionStatus, "active");
  });

  it("lab price is configurable and defaults to the pharmacy price", () => {
    assert.equal(facilityPlanAmountDop("pharmacy"), 2000);
    assert.equal(facilityPlanAmountDop("laboratory"), 2000);
    process.env.LAB_PLAN_MONTHLY_AMOUNT_DOP = "3500";
    try {
      assert.equal(facilityPlanAmountDop("laboratory"), 3500);
      assert.equal(facilityPlanAmountDop("pharmacy"), 2000);
    } finally {
      delete process.env.LAB_PLAN_MONTHLY_AMOUNT_DOP;
    }
  });

  it("Stripe price specs + checkout params for facilities", () => {
    assert.equal(STRIPE_PRICE_SPECS.pharmacy_monthly.unitAmountCentavos, 200_000);
    assert.equal(STRIPE_PRICE_SPECS.pharmacy_monthly.interval, "month");
    assert.equal(STRIPE_PRICE_SPECS.pharmacy_monthly.envVar, "STRIPE_PRICE_PHARMACY_MONTHLY");
    assert.equal(STRIPE_PRICE_SPECS.lab_monthly.envVar, "STRIPE_PRICE_LAB_MONTHLY");
    const p = buildFacilityCheckoutParams({
      priceId: "price_x",
      successUrl: "https://www.doctoresrd.com/farmacia",
      cancelUrl: "https://www.doctoresrd.com/farmacia",
      facility: { id: "fac-9", kind: "pharmacy", email: "a@b.do" },
    });
    assert.equal(p.mode, "subscription");
    assert.equal(p.metadata?.facilityId, "fac-9");
    assert.equal(p.metadata?.kind, "facility_subscribe");
  });

  it("Stripe webhook activates a facility plan (doctor handlers untouched)", async () => {
    const f = facilities.find((x) => x.email === DEMO_PHARMACY_NO_PLAN_EMAIL)!;
    await handleStripeWebhook(
      JSON.stringify({
        id: "evt_fac_1",
        type: "checkout.session.completed",
        data: { object: { id: "cs_fac_1", payment_status: "paid", subscription: "sub_fac_1", metadata: { kind: "facility_subscribe", facilityId: f.id } } },
      }),
      undefined
    );
    assert.equal(f.subscriptionStatus, "active");
    assert.equal(f.stripeSubscriptionId, "sub_fac_1");
    await handleStripeWebhook(
      JSON.stringify({ id: "evt_fac_2", type: "customer.subscription.deleted", data: { object: { id: "sub_fac_1", metadata: {} } } }),
      undefined
    );
    assert.equal(f.subscriptionStatus, "canceled");
  });
});

describe("Buscar Paciente: permissions, gating and access log", () => {
  const LOOKUP = "/patients/lookup";

  it("anonymous → 401; patient → 403 (patients can never search)", async () => {
    assert.equal((await call(LOOKUP, { json: { cedula: DEMO_PATIENT_CEDULA } })).status, 401);
    const token = await login("patient", DEMO_PATIENT_EMAIL);
    const r = await call(LOOKUP, { token, json: { cedula: DEMO_PATIENT_CEDULA } });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, "FORBIDDEN");
    assert.equal((await call(`${LOOKUP}/history`, { token })).status, 403);
    assert.equal(accessLog.all().length, 0);
  });

  it("pharmacy without an active plan is blocked (PLAN_REQUIRED), nothing logged", async () => {
    const token = await login("pharmacy", DEMO_PHARMACY_NO_PLAN_EMAIL);
    const r = await call(LOOKUP, { token, json: { cedula: DEMO_PATIENT_CEDULA } });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, "PLAN_REQUIRED");
    assert.equal(accessLog.all().length, 0);
  });

  it("pharmacy with a plan finds the patient; the lookup is logged (ip hashed, no cédula)", async () => {
    const token = await login("pharmacy", DEMO_PHARMACY_EMAIL);
    const r = await call(LOOKUP, { token, json: { cedula: "001-1234567-8" }, ip: "203.0.113.7" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.name, "Juan Pérez");
    assert.equal(r.body.cedula, "001-1234567-8");
    assert.equal(r.body.bloodType, "O+");
    assert.ok(!("email" in r.body) && !("phone" in r.body) && !("passwordHash" in r.body));
    const rows = accessLog.all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].action, "patient.lookup");
    assert.equal(rows[0].actorType, "pharmacy");
    assert.equal(rows[0].actorId, "fac-1");
    assert.equal(rows[0].patientId, "pat-1");
    assert.equal(rows[0].userAgent, "emr-test");
    assert.match(rows[0].ipHash!, /^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(rows).includes(DEMO_PATIENT_CEDULA));
    assert.ok(!JSON.stringify(rows).includes("203.0.113.7"));
  });

  it("a miss is logged too (lookup_miss, no patient)", async () => {
    const token = await login("laboratory", DEMO_LAB_EMAIL);
    const r = await call(LOOKUP, { token, json: { cedula: "999-9999999-9" } });
    assert.equal(r.status, 404);
    assert.equal(r.body.code, "PATIENT_NOT_FOUND");
    const rows = accessLog.all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].action, "patient.lookup_miss");
    assert.equal(rows[0].patientId, null);
    assert.equal(rows[0].actorType, "laboratory");
  });

  it("invalid cédula → 400", async () => {
    const r = await call(LOOKUP, { token: doctorToken(), json: { cedula: "12345" } });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "INVALID_CEDULA");
  });

  it("doctors: verified + active plan may search; unverified or no plan are blocked", async () => {
    let r = await call(LOOKUP, { token: doctorToken("doc-1"), json: { cedula: DEMO_PATIENT_CEDULA } });
    assert.equal(r.status, 200);
    assert.equal(accessLog.all()[0].actorType, "doctor");
    r = await call(LOOKUP, { token: doctorToken("doc-3"), json: { cedula: DEMO_PATIENT_CEDULA } });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, "VERIFICATION_REQUIRED");
    r = await call(LOOKUP, { token: doctorToken("doc-7"), json: { cedula: DEMO_PATIENT_CEDULA } });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, "PLAN_REQUIRED");
  });

  it("Historial lists previously looked-up patients (masked cédula) and can re-open them (logged)", async () => {
    const token = await login("pharmacy", DEMO_PHARMACY_EMAIL);
    await call(LOOKUP, { token, json: { cedula: DEMO_PATIENT_CEDULA } });
    await call(LOOKUP, { token, json: { cedula: "402-1234567-1" } });
    await call(LOOKUP, { token, json: { cedula: DEMO_PATIENT_CEDULA } });
    let r = await call(`${LOOKUP}/history`, { token });
    assert.equal(r.status, 200);
    assert.equal(r.body.length, 2);
    assert.equal(r.body[0].patientId, "pat-1");
    assert.equal(r.body[0].views, 2);
    assert.equal(r.body[0].cedulaMasked, "***-****567-8");
    assert.ok(!JSON.stringify(r.body).includes(DEMO_PATIENT_CEDULA));

    r = await call(LOOKUP, { token, json: { patientId: "pat-1" } });
    assert.equal(r.status, 200);
    assert.equal(accessLog.all().length, 4);
    // Another account can't open a patient by id it never looked up.
    const lab = await login("laboratory", DEMO_LAB_EMAIL);
    r = await call(LOOKUP, { token: lab, json: { patientId: "pat-1" } });
    assert.equal(r.status, 404);
    // History is per account.
    r = await call(`${LOOKUP}/history`, { token: lab });
    assert.deepEqual(r.body, []);
  });

  it("is rate-limited per account", async () => {
    const token = await login("laboratory", DEMO_LAB_EMAIL);
    for (let i = 0; i < LOOKUPS_PER_ACCOUNT; i++) {
      const r = await call(LOOKUP, { token, json: { cedula: DEMO_PATIENT_CEDULA }, ip: `198.51.100.${i}` });
      assert.equal(r.status, 200);
    }
    const r = await call(LOOKUP, { token, json: { cedula: DEMO_PATIENT_CEDULA }, ip: "198.51.100.250" });
    assert.equal(r.status, 429);
  });

  it("refuses to answer when the access log can't be written", async () => {
    resetAccessLogForTests({
      storage: "database",
      async append() {
        throw new Error("db down");
      },
      async lookupHistory() {
        return [];
      },
      async forPatient() {
        return [];
      },
      async search() {
        return { items: [], total: 0 };
      },
      async hasLookedUp() {
        return false;
      },
    });
    const r = await call(LOOKUP, { token: doctorToken(), json: { cedula: DEMO_PATIENT_CEDULA } });
    assert.equal(r.status, 503);
    assert.equal(r.body.code, "ACCESS_LOG_FAILED");
    assert.ok(!r.text.includes("Juan"));
  });

  it("access log rows are immutable (append-only)", async () => {
    await call(LOOKUP, { token: doctorToken(), json: { cedula: DEMO_PATIENT_CEDULA } });
    const row = (accessLog as unknown as { rows: object[] }).rows[0];
    assert.ok(Object.isFrozen(row));
  });
});

describe("patients never leak into public routes", () => {
  it("no patient data in doctor search / profile / reviews / health", async () => {
    for (const path of ["/doctors", "/doctors/doc-1", "/doctors/doc-1/reviews", "/health", "/specialties"]) {
      const r = await call(path);
      assert.equal(r.status, 200, path);
      for (const needle of [DEMO_PATIENT_CEDULA, "001-1234567-8", DEMO_PATIENT_EMAIL, "pat-1", "cedula"]) {
        assert.ok(!r.text.includes(needle), `${path} leaks ${needle}`);
      }
    }
  });

  it("there is no route to list or search patients", async () => {
    for (const path of ["/patients", "/patients?cedula=00112345678", "/patients/pat-1", "/patients/search?q=Juan"]) {
      const r = await call(path, { token: doctorToken() });
      assert.ok(r.status === 404 || r.status === 403 || r.status === 401, `${path} → ${r.status}`);
      assert.ok(!r.text.includes("Juan"));
    }
  });
});

describe("reviews by logged-in patients", () => {
  it("anonymous reviews are refused; a patient's review is linked (privately) to the account", async () => {
    const before = reviews.length;
    let r = await call("/reviews", { json: { doctorId: "doc-1", comment: "Muy buena atención", patientDisplayName: "Anónimo" } });
    assert.equal(r.status, 401);
    assert.equal(r.body.code, "PATIENT_LOGIN_REQUIRED");
    assert.equal(reviews.length, before, "nothing stored");

    const token = await login("patient", DEMO_PATIENT_EMAIL);
    r = await call("/reviews", { token, json: { doctorId: "doc-1", comment: "Excelente doctora" } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.patientDisplayName, "Juan P.", "first name + last initial from the account");
    assert.ok(!("patientId" in r.body));
    // A name sent by the client is ignored.
    const spoof = await call("/reviews", { token, json: { doctorId: "doc-1", comment: "Otra reseña", patientDisplayName: "Dra. Falsa" } });
    assert.equal(spoof.status, 201);
    assert.equal(spoof.body.patientDisplayName, "Juan P.");
    // Doctors, admins: 403; anonymous: 401 (nothing stored).
    const admin = signToken({ sub: "admin", role: "admin", email: "admin" });
    resetAllRateLimitsForTests();
    const count = reviews.length;
    const a = await call("/reviews", { token: admin, json: { doctorId: "doc-1", comment: "x" } });
    assert.equal(a.status, 403);
    assert.equal(a.body.code, "ACCOUNT_CANNOT_REVIEW");
    const d = await call("/reviews", { token: signToken({ sub: "doc-2", role: "doctor", email: "d@example.com" }), json: { doctorId: "doc-1", comment: "x" } });
    assert.equal(d.status, 403);
    assert.equal(d.body.code, "DOCTOR_CANNOT_REVIEW");
    assert.equal(reviews.length, count);
    assert.equal(reviews.find((x) => x.id === r.body.id)!.patientId, "pat-1");

    const pharmacy = await login("pharmacy", DEMO_PHARMACY_EMAIL);
    r = await call("/reviews", { token: pharmacy, json: { doctorId: "doc-1", comment: "x", patientDisplayName: "x" } });
    assert.equal(r.status, 403);
    assert.equal(r.body.code, "ACCOUNT_CANNOT_REVIEW");
  });
});

describe("persistence mapping for patients / facilities", () => {
  it("round-trips through database rows", () => {
    const ctx = buildCollectContext(() => undefined);
    const rows: Record<string, Row[]> = {};
    for (const t of TABLES) rows[t.name] = t.collect(ctx);
    assert.ok(rows.patient.length >= 2 && rows.facility.length >= 3);
    const snap = {} as DbSnapshot;
    for (const t of TABLES) {
      (snap as Record<string, Row[]>)[t.name] = rows[t.name].map((r) => {
        const o: Row = JSON.parse(JSON.stringify(r));
        for (const f of [...(t.dateFields ?? []), ...(t.dateOnlyFields ?? [])]) {
          if (o[f] !== null && o[f] !== undefined) {
            o[f] = new Date(t.dateOnlyFields?.includes(f) ? `${o[f]}T00:00:00.000Z` : String(o[f]));
          }
        }
        return o;
      });
    }
    applySnapshot(snap);
    const again: Record<string, Row[]> = {};
    const ctx2 = buildCollectContext(() => undefined);
    for (const t of TABLES) again[t.name] = t.collect(ctx2);
    assert.deepEqual(again.patient, rows.patient);
    assert.deepEqual(again.facility, rows.facility);
    assert.equal(getPatient("pat-1")!.cedula, DEMO_PATIENT_CEDULA);
  });
});

describe("publicReviewerName", () => {
  it("first name + last initial", async () => {
    const { publicReviewerName } = await import("../routes/reviews");
    assert.equal(publicReviewerName("María Pérez"), "María P.");
    assert.equal(publicReviewerName("  maría del Carmen  gómez  "), "maría G.");
    assert.equal(publicReviewerName("Ángel"), "Ángel");
    assert.equal(publicReviewerName("   "), "Paciente");
    assert.equal(publicReviewerName("José Ñúñez"), "José Ñ.");
  });
});
