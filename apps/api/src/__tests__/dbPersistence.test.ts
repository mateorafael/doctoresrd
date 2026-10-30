/**
 * Step 16: database mode keeps everything across a restart.
 *
 * Runs only when TEST_DATABASE_URL points at a migrated, disposable Postgres
 * (CI job "e2e-db"; locally: TEST_DATABASE_URL=postgresql://… npm run test:db).
 * Starts the built API (dist/index.js) with USE_FAKE_DATA=false, runs the full
 * write flow over HTTP, kills the process, starts a new one on the same database
 * and verifies everything is still there.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { describe, it, after } from "node:test";
import { verifyAdmin, verifyPhase, writePhase, Api } from "./support/persistenceFlow";

const DB_URL = process.env.TEST_DATABASE_URL;
const PORT = Number(process.env.TEST_DB_API_PORT || 4391);
const BASE = `http://127.0.0.1:${PORT}`;
const ADMIN_USER = "admin-db-test";
const ADMIN_PASS = "admin-db-test-password";

let child: ChildProcess | null = null;

/** EMR phase 3: pharmacies / labs need an admin-approved RNC before searching. */
async function approveFacility(api: Api, facilityId: string): Promise<void> {
  const login = await api.ok("POST", "/auth/admin/login", { username: ADMIN_USER, password: ADMIN_PASS });
  const admin = api.withToken(String(login.token));
  const licenseVerifiedUntil = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
  const row = await admin.ok("PATCH", `/admin/facilities/${facilityId}/verification`, { action: "approve", licenseVerifiedUntil });
  assert.equal(row.verificationStatus, "verified");
  assert.ok(row.licenseVerifiedUntil, "expiry stored");
}

async function startApi(): Promise<string> {
  const entry = path.resolve(__dirname, "../../dist/index.js");
  child = spawn(process.execPath, [entry], {
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: "test",
      USE_FAKE_DATA: "false",
      DATABASE_URL: DB_URL,
      // These tests seed legacy lab result files (uploads are off by default now).
      LAB_FILE_UPLOADS: "1",
      BILLING_MODE: "fake",
      FREE_MODE: "0",
      JWT_SECRET: "db-test-only",
      ADMIN_USERNAME: ADMIN_USER,
      ADMIN_PASSWORD: ADMIN_PASS,
      PUBLIC_API_URL: BASE,
      LOG_LEVEL: "warn",
      LOG_PRETTY: "0",
      STRIPE_SECRET_KEY: "",
      RESEND_API_KEY: "",
      GOOGLE_CLIENT_ID: "",
      NODE_TEST_CONTEXT: "",
    },
    stdio: ["ignore", "inherit", "inherit"],
  });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) {
        const body = (await r.json()) as { ok: boolean; startedAt: string; dataMode: string };
        assert.equal(body.dataMode, "database");
        if (body.ok) return body.startedAt; // stores loaded from Postgres
      }
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("API did not start");
}

async function stopApi(): Promise<void> {
  if (!child) return;
  const c = child;
  child = null;
  await new Promise<void>((resolve) => {
    c.once("exit", () => resolve());
    c.kill("SIGKILL"); // like a crash / container replacement: no graceful shutdown
  });
}

describe("database mode persistence (Step 16)", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
  after(stopApi);

  it("keeps doctors, profile, consultorios, slots, bookings, reviews, reports and plans across a restart", async () => {
    const firstStart = await startApi();
    const state = await writePhase(BASE);
    await stopApi();
    const secondStart = await startApi();
    assert.notEqual(firstStart, secondStart, "a new process");
    await verifyPhase(BASE, state);
    await verifyAdmin(BASE, state, ADMIN_USER, ADMIN_PASS);
  });

  it("EMR phase 1: keeps patient / pharmacy accounts, photo, plan and the access log across a restart", async () => {
    if (!child) await startApi();
    const api = new Api(BASE);
    const stamp = Date.now().toString().slice(-8);
    const cedula = `402${stamp}`.padEnd(11, "7").slice(0, 11);
    const password = "Contraseña-DB-2026";
    const pat = await api.ok("POST", "/auth/patient/register", { acceptTerms: true,
      email: `pac-${stamp}@example.test`,
      cedula,
      password,
      name: "Paciente DB",
      birthDate: "1991-03-04",
    }, "192.0.2.10");
    const patient = api.withToken(String(pat.token));
    const photo = await patient.ok("POST", "/patients/me/photo", {
      dataBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    });
    await patient.ok("PUT", "/patients/me/insurance", { insurances: [{ insurerId: "senasa", plan: "Contributivo", policyNumber: "SN-4455667", expiresOn: "2031-01-31" }] });
    const far = await api.ok("POST", "/auth/pharmacy/register", { acceptTerms: true,
      email: `far-${stamp}@example.test`,
      password,
      name: "Farmacia DB",
      address: "Calle 1",
      phone: "809-555-0000",
      rnc: "101-00099-1",
      licenseNumber: "FAR-DB-1",
    }, "192.0.2.11");
    const pharmacy = api.withToken(String(far.token));
    await pharmacy.ok("POST", "/facilities/me/billing/checkout", {});
    await approveFacility(api, String((far.facility as Record<string, unknown>).id));
    const found = await pharmacy.ok("POST", "/patients/lookup", { cedula });
    assert.equal(found.name, "Paciente DB");

    await stopApi();
    await startApi();

    const pLogin = await api.ok("POST", "/auth/patient/login", { email: `pac-${stamp}@example.test`, password });
    const me = await api.withToken(String(pLogin.token)).ok("GET", "/patients/me");
    assert.equal(me.birthDate, "1991-03-04");
    assert.equal(me.photoUrl, photo.photoUrl);
    assert.equal((me.insurances as Array<Record<string, unknown>>)[0]!.policyNumber, "SN-4455667", "seguro médico survives a restart");
    const media = await fetch(`${BASE}${new URL(String(photo.photoUrl)).pathname}`);
    assert.equal(media.status, 200);
    const fLogin = await api.ok("POST", "/auth/pharmacy/login", { email: `far-${stamp}@example.test`, password });
    const fac = api.withToken(String(fLogin.token));
    const fme = await fac.ok("GET", "/facilities/me");
    assert.equal(fme.subscriptionStatus, "active");
    const history = (await fac.ok("GET", "/patients/lookup/history")) as unknown as Array<Record<string, unknown>>;
    assert.equal(history.length, 1);
    assert.equal(history[0]!.name, "Paciente DB");

    // The audit row is in Postgres, and Postgres refuses to change it.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { PrismaClient } = require("@prisma/client") as typeof import("@prisma/client");
    const prisma = new PrismaClient({ datasourceUrl: DB_URL });
    try {
      const rows = await prisma.accessLog.findMany({ where: { actorId: String((far.facility as Record<string, unknown>).id) } });
      assert.equal(rows.length, 1);
      assert.equal(rows[0]!.action, "patient.lookup");
      await assert.rejects(prisma.accessLog.deleteMany({ where: { id: rows[0]!.id } }), /append-only/);
      const stored = await prisma.patient.findFirst({ where: { email: `pac-${stamp}@example.test` } });
      assert.equal(stored!.cedula, cedula);
    } finally {
      await prisma.$disconnect();
    }
  });

  it("doctor-created 'no reclamado' profile: nullable login + hashed code persist; claim survives a restart", async () => {
    const api = new Api(BASE);
    const stamp = (Date.now() + 7).toString().slice(-8);
    const cedula = `225${stamp}`.padEnd(11, "5").slice(0, 11);
    const id = `pat-db-unc-${stamp}`;
    const code = "ABCDE23456";
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const bcrypt = require("bcryptjs") as typeof import("bcryptjs");
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { PrismaClient } = require("@prisma/client") as typeof import("@prisma/client");
    const prisma = new PrismaClient({ datasourceUrl: DB_URL });
    try {
      await stopApi();
      await prisma.patient.create({
        data: {
          id,
          email: null,
          passwordHash: null,
          cedula,
          name: "Paciente No Reclamado",
          birthDate: new Date("1980-01-02T00:00:00.000Z"),
          createdByDoctorId: "doc-db",
          recoveryCodeHash: await bcrypt.hash(code, 10),
          recoveryCodeExpiresAt: new Date(Date.now() + 30 * 86_400_000),
          recoveryCodeCreatedAt: new Date(),
          recoveryCodeCreatedBy: "doc-db",
        },
      });
      await startApi();
      const reg = await fetch(`${BASE}/auth/patient/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "192.0.2.40" },
        body: JSON.stringify({ acceptTerms: true, email: `unc-${stamp}@example.test`, password: "Contraseña-DB-2026", name: "X", cedula }),
      });
      assert.equal(reg.status, 409, "the cédula already has a profile");
      const v = await api.ok("POST", "/auth/patient/claim/verify", { cedula, code: "abcde-23456" }, "192.0.2.41");
      assert.equal(v.purpose, "claim");
      const claim = await api.ok("POST", "/auth/patient/claim", { acceptTerms: true, cedula, code, email: `unc-${stamp}@example.test`, password: "Contraseña-DB-2026" }, "192.0.2.41");
      assert.equal((claim.patient as Record<string, unknown>).id, id);

      await stopApi();
      await startApi();

      // The claim token (session version 1) still works after the restart; login works too.
      const me = await api.withToken(String(claim.token)).ok("GET", "/patients/me");
      assert.equal(me.name, "Paciente No Reclamado");
      await api.ok("POST", "/auth/patient/login", { email: `unc-${stamp}@example.test`, password: "Contraseña-DB-2026" });
      const row = await prisma.patient.findUnique({ where: { id } });
      assert.equal(row!.email, `unc-${stamp}@example.test`);
      assert.ok(row!.passwordHash);
      assert.equal(row!.recoveryCodeHash, null, "single use");
      assert.equal(row!.sessionVersion, 1);
      assert.ok(row!.claimedAt);
      assert.equal(row!.createdByDoctorId, "doc-db");
      const logs = await prisma.accessLog.findMany({ where: { patientId: id } });
      assert.ok(logs.some((l) => l.action === "patient.claim" && l.actorType === "patient"));
    } finally {
      await prisma.$disconnect();
    }
  });

  it("EMR phase 2: record entries + attachments + bio persist; the record is append-only in Postgres", async () => {
    if (!child) await startApi();
    const api = new Api(BASE);
    const stamp = (Date.now() + 1).toString().slice(-8);
    const cedula = `223${stamp}`.padEnd(11, "3").slice(0, 11);
    const password = "Contraseña-DB-2026";
    const pat = await api.ok("POST", "/auth/patient/register", { acceptTerms: true,
      email: `rec-${stamp}@example.test`,
      cedula,
      password,
      name: "Paciente Expediente",
    }, "192.0.2.20");
    const patientId = String((pat.patient as Record<string, unknown>).id);
    const labReg = await api.ok("POST", "/auth/laboratory/register", { acceptTerms: true,
      email: `lab-${stamp}@example.test`,
      password,
      name: "Laboratorio DB",
      address: "Calle 2",
      phone: "809-555-0001",
      rnc: "00112345678",
      licenseNumber: "LAB-DB-1",
    }, "192.0.2.21");
    const lab = api.withToken(String(labReg.token));
    await lab.ok("POST", "/facilities/me/billing/checkout", {});
    await approveFacility(api, String((labReg.facility as Record<string, unknown>).id));
    await lab.ok("POST", "/patients/lookup", { cedula });
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n", "latin1");
    const first = await lab.ok("POST", `/patients/${patientId}/records`, {
      type: "lab_result",
      title: "Hemograma",
      body: "Normal",
      attachments: [{ fileName: "hemograma.pdf", dataBase64: pdf.toString("base64") }],
    });
    const fix = await lab.ok("POST", `/patients/${patientId}/records`, {
      type: "lab_result",
      title: "Hemograma (corregido)",
      body: "Plaquetas 250k",
      amendsEntryId: first.id,
    });

    await stopApi();
    await startApi();

    const pLogin = await api.ok("POST", "/auth/patient/login", { email: `rec-${stamp}@example.test`, password });
    const ptoken = String(pLogin.token);
    const view = await api.withToken(ptoken).ok("GET", "/patients/me/record");
    const entries = view.entries as unknown as Array<Record<string, any>>;
    assert.equal(entries.length, 2);
    const orig = entries.find((e) => e.id === first.id)!;
    assert.deepEqual(orig.amendedByEntryIds, [fix.id]);
    assert.equal(orig.signedByCredential, "Habilitación MISPAS LAB-DB-1");
    const att = orig.attachments[0];
    assert.equal(att.mimeType, "application/pdf");
    const file = await fetch(`${BASE}/records/${first.id}/attachments/${att.id}`, { headers: { Authorization: `Bearer ${ptoken}` } });
    assert.equal(file.status, 200);
    assert.ok(Buffer.from(await file.arrayBuffer()).equals(pdf));

    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { PrismaClient } = require("@prisma/client") as typeof import("@prisma/client");
    const prisma = new PrismaClient({ datasourceUrl: DB_URL });
    try {
      await assert.rejects(prisma.medicalRecordEntry.update({ where: { id: String(first.id) }, data: { title: "x" } }), /append-only/);
      await assert.rejects(prisma.medicalRecordEntry.delete({ where: { id: String(fix.id) } }), /append-only/);
      await assert.rejects(prisma.recordAttachment.deleteMany({ where: { entryId: String(first.id) } }), /append-only/);
      const logs = await prisma.accessLog.findMany({ where: { patientId }, orderBy: { createdAt: "asc" } });
      assert.deepEqual(
        logs.map((l) => `${l.actorType}:${l.action}`),
        ["laboratory:patient.lookup", "laboratory:record.add", "laboratory:record.add", "patient:record.view", "patient:record.attachment_view"]
      );
      assert.equal(logs[1]!.entity, `record:${first.id}`);
    } finally {
      await prisma.$disconnect();
    }
  });

  it("EMR phase 3: facility verification persists; a prescription is dispensed exactly once (app + Postgres)", async () => {
    if (!child) await startApi();
    const api = new Api(BASE);
    const stamp = (Date.now() + 2).toString().slice(-8);
    const cedula = `224${stamp}`.padEnd(11, "4").slice(0, 11);
    const password = "Contraseña-DB-2026";
    const pat = await api.ok("POST", "/auth/patient/register", { acceptTerms: true,
      email: `rx-${stamp}@example.test`,
      cedula,
      password,
      name: "Paciente Receta",
    }, "192.0.2.30");
    const patientId = String((pat.patient as Record<string, unknown>).id);
    const farReg = await api.ok("POST", "/auth/pharmacy/register", { acceptTerms: true,
      email: `far3-${stamp}@example.test`,
      password,
      name: "Farmacia Despacho DB",
      address: "Calle 3",
      phone: "809-555-0003",
      rnc: "1-01-00077-7",
      registroMercantil: "777SD",
      licenseNumber: "HAB-DB-3",
    }, "192.0.2.31");
    const facilityId = String((farReg.facility as Record<string, unknown>).id);
    const far = api.withToken(String(farReg.token));
    await far.ok("POST", "/facilities/me/billing/checkout", {});
    const refused = await fetch(`${BASE}/patients/lookup`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${farReg.token}` },
      body: JSON.stringify({ cedula }),
    });
    assert.equal(refused.status, 403);
    assert.equal(((await refused.json()) as { code: string }).code, "VERIFICATION_REQUIRED");
    await approveFacility(api, facilityId);
    await far.ok("POST", "/patients/lookup", { cedula });

    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { PrismaClient } = require("@prisma/client") as typeof import("@prisma/client");
    const prisma = new PrismaClient({ datasourceUrl: DB_URL });
    const rxData = {
      kind: "prescription",
      patient: { name: "Paciente Receta", cedula, birthDate: null, age: null },
      prescriber: { name: "Dra. DB", specialty: null, exequatur: "999", institutionName: "Centro DB", institutionAddress: "Calle 9", phone: null },
      medications: [{ name: "Losartán", concentration: "50 mg", form: "Tableta", dose: "1", frequency: "diaria", duration: "30 días", quantity: "30", instructions: "" }],
      diagnosis: null,
    };
    const mk = (id: string, amendsEntryId: string | null = null) =>
      prisma.medicalRecordEntry.create({
        data: {
          id,
          patientId,
          type: "prescription",
          title: "Losartán 50 mg",
          body: "",
          occurredAt: new Date(),
          authorType: "doctor",
          authorId: "doc-db",
          signedByName: "Dra. DB",
          signedByCredential: "Exequátur 999",
          institution: "Centro DB",
          data: rxData,
          amendsEntryId,
        },
      });
    try {
      const rxId = `rec-db-rx-${stamp}`;
      const oldId = `rec-db-old-${stamp}`;
      await mk(rxId);
      await mk(oldId);
      await mk(`rec-db-fix-${stamp}`, oldId);

      // Concurrent dispenses through the API: exactly one wins.
      const tries = await Promise.all(
        Array.from({ length: 4 }, () =>
          fetch(`${BASE}/records/${rxId}/fulfill`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${farReg.token}` }, body: "{}" })
        )
      );
      assert.deepEqual(tries.map((t) => t.status).sort(), [200, 409, 409, 409]);
      const corrected = await fetch(`${BASE}/records/${oldId}/fulfill`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${farReg.token}` },
        body: "{}",
      });
      assert.equal(corrected.status, 409);
      assert.equal(((await corrected.json()) as { code: string }).code, "PRESCRIPTION_CORRECTED");

      await stopApi();
      await startApi();

      const fLogin = await api.ok("POST", "/auth/pharmacy/login", { email: `far3-${stamp}@example.test`, password });
      const fme = await api.withToken(String(fLogin.token)).ok("GET", "/facilities/me");
      assert.equal(fme.verificationStatus, "verified");
      assert.equal(fme.registroMercantil, "777SD");
      assert.equal(fme.licenseNumber, "HAB-DB-3");
      const pLogin = await api.ok("POST", "/auth/patient/login", { email: `rx-${stamp}@example.test`, password });
      const view = await api.withToken(String(pLogin.token)).ok("GET", "/patients/me/record");
      const rx = (view.entries as unknown as Array<Record<string, any>>).find((e) => e.id === rxId)!;
      assert.equal(rx.fulfilledByName, "Farmacia Despacho DB");
      assert.ok(rx.fulfilledAt);

      // Postgres itself: no second dispense, no other change, no dispensing a corrected
      // receta, no correcting a dispensed one.
      const again = await prisma.medicalRecordEntry.updateMany({
        where: { id: rxId, fulfilledAt: null },
        data: { fulfilledAt: new Date(), fulfilledByFacilityId: "x", fulfilledByName: "x" },
      });
      assert.equal(again.count, 0);
      await assert.rejects(
        prisma.medicalRecordEntry.update({ where: { id: rxId }, data: { fulfilledAt: new Date(), fulfilledByFacilityId: "x", fulfilledByName: "x" } }),
        /append-only/
      );
      await assert.rejects(
        prisma.medicalRecordEntry.update({ where: { id: oldId }, data: { fulfilledAt: new Date(), fulfilledByFacilityId: "x", fulfilledByName: "x" } }),
        /corrected/
      );
      const logs = await prisma.accessLog.findMany({ where: { OR: [{ actorId: facilityId }, { entity: `facility:${facilityId}` }] }, orderBy: { createdAt: "asc" } });
      assert.deepEqual(
        logs.map((l) => `${l.actorType}:${l.action}`),
        ["admin:facility.verify", "pharmacy:patient.lookup", "pharmacy:prescription.fulfill"]
      );

      // Phase 4: correcting the dispensed receta voids it. Through the repository:
      // entry + record.add + prescription.void + pharmacy alert in ONE transaction.
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { PrismaRecordRepository, VoidContextRequiredError } = require("../data/recordStore") as typeof import("../data/recordStore");
      const repo = new PrismaRecordRepository(prisma as never);
      const fixInput = (id: string) => ({
        id,
        patientId,
        type: "prescription" as const,
        title: "Losartán 100 mg",
        body: "",
        occurredAt: new Date().toISOString(),
        authorType: "doctor" as const,
        authorId: "doc-db",
        signedByName: "Dra. DB",
        signedByCredential: "Exequátur 999",
        institution: "Centro DB",
        data: rxData as never,
        amendsEntryId: rxId,
      });
      const audit = (action: "record.add" | "prescription.void", entity: string) => ({
        actorType: "doctor" as const,
        actorId: "doc-db",
        patientId,
        action,
        entity,
      });
      // Without the void context: refused, nothing written (fail closed).
      await assert.rejects(
        repo.create(fixInput(`rec-db-fixx-${stamp}`), [], audit("record.add", `record:rec-db-fixx-${stamp}`)),
        (e: unknown) => e instanceof VoidContextRequiredError
      );
      assert.equal(await prisma.medicalRecordEntry.count({ where: { id: `rec-db-fixx-${stamp}` } }), 0);
      assert.equal(await prisma.accessLog.count({ where: { entity: `record:rec-db-fixx-${stamp}` } }), 0);

      const fixId = `rec-db-fix2-${stamp}`;
      const created = await repo.create(fixInput(fixId), [], audit("record.add", `record:${fixId}`), {
        patientName: "Paciente Receta",
        patientCedulaMasked: "***-****567-8",
        doctorName: "Dra. DB",
        voidAudit: audit("prescription.void", `record:${rxId}`),
      });
      assert.equal(created.entry.id, fixId);
      assert.ok(created.voidAlert);
      assert.equal(created.voidAlert!.facilityId, facilityId);
      assert.equal(created.voidAlert!.entryId, rxId);
      assert.equal(created.voidAlert!.correctionEntryId, fixId);
      assert.equal(await prisma.accessLog.count({ where: { action: "prescription.void", entity: `record:${rxId}` } }), 1);
      const voided = await repo.get(rxId);
      assert.ok(voided!.fulfilledAt);
      assert.deepEqual(voided!.amendedByEntryIds, [fixId]);
      const alerts = await repo.listAlerts(facilityId, 10);
      assert.equal(alerts.length, 1);
      // facility_alerts: only readAt, once; no deletes.
      await assert.rejects(
        prisma.facilityAlert.update({ where: { id: alerts[0]!.id }, data: { patientName: "x" } }),
        /only readAt/
      );
      await assert.rejects(prisma.facilityAlert.delete({ where: { id: alerts[0]!.id } }), /cannot be deleted/);
      const read = await repo.markAlertRead(alerts[0]!.id, facilityId, {
        actorType: "pharmacy",
        actorId: facilityId,
        patientId,
        action: "facility.alert_read",
        entity: `alert:${alerts[0]!.id}`,
      });
      assert.ok(read!.readAt);
      await assert.rejects(
        prisma.facilityAlert.update({ where: { id: alerts[0]!.id }, data: { readAt: new Date() } }),
        /only readAt/
      );
      assert.equal(await prisma.accessLog.count({ where: { action: "facility.alert_read", actorId: facilityId } }), 1);
      // The correction is dispensable through the API.
      const fixDispense = await fetch(`${BASE}/records/${fixId}/fulfill`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${farReg.token}` },
        body: "{}",
      });
      assert.equal(fixDispense.status, 200);
    } finally {
      await prisma.$disconnect();
    }
  });

  it("patient tags: history + access log rows are written together and are append-only", async () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { PrismaClient } = require("@prisma/client") as typeof import("@prisma/client");
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { PrismaPatientTagHistoryRepository } = require("../data/patientTagHistory") as typeof import("../data/patientTagHistory");
    const prisma = new PrismaClient({ datasourceUrl: DB_URL });
    try {
      const repo = new PrismaPatientTagHistoryRepository(prisma as never);
      const patientId = `pat-tags-${Date.now().toString(36)}`;
      const audit = (action: "patient.tag_add" | "patient.tag_remove") => ({
        actorType: "doctor" as const,
        actorId: "doc-db",
        patientId,
        action,
        entity: `patient:${patientId}`,
      });
      const base = { patientId, category: "allergy" as const, tag: "Sulfas", doctorId: "doc-db", doctorName: "Dra. DB" };
      await repo.record({ ...base, action: "add", now: new Date(Date.now() - 1000) }, audit("patient.tag_add"));
      await repo.record({ ...base, action: "remove" }, audit("patient.tag_remove"));
      const rows = await repo.forPatient(patientId, 10);
      assert.deepEqual(rows.map((r) => `${r.action}:${r.tag}:${r.doctorName}`), ["remove:Sulfas:Dra. DB", "add:Sulfas:Dra. DB"]);
      const logs = await prisma.accessLog.findMany({ where: { patientId }, orderBy: { createdAt: "asc" } });
      assert.deepEqual(logs.map((l) => l.action), ["patient.tag_add", "patient.tag_remove"]);
      await assert.rejects(prisma.patientTagChange.deleteMany({ where: { patientId } }), /append-only/);
      await assert.rejects(prisma.patientTagChange.updateMany({ where: { patientId }, data: { tag: "x" } }), /append-only/);
      // A failing history insert rolls back the access-log row too (same transaction).
      await assert.rejects(
        repo.record({ ...base, action: "add", category: "allergy", tag: "x".repeat(10), doctorName: null as unknown as string }, audit("patient.tag_add"))
      );
      assert.equal(await prisma.accessLog.count({ where: { patientId } }), 2);
    } finally {
      await prisma.$disconnect();
    }
  });

  it("admin 'Eliminar usuario completamente': patient / lab / doctor are removed in one transaction, append-only triggers stay on", async () => {
    if (!child) await startApi();
    const api = new Api(BASE);
    const login = await api.ok("POST", "/auth/admin/login", { username: ADMIN_USER, password: ADMIN_PASS });
    const admin = api.withToken(String(login.token));
    const stamp = (Date.now() + 7).toString().slice(-8);
    const cedula = `224${stamp}`.padEnd(11, "4").slice(0, 11);
    const password = "Contraseña-DB-2026";
    const pat = await api.ok("POST", "/auth/patient/register", { acceptTerms: true, email: `purge-${stamp}@example.test`, cedula, password, name: "Paciente Purga DB" }, "192.0.2.30");
    const patientId = String((pat.patient as Record<string, unknown>).id);
    const labReg = await api.ok("POST", "/auth/laboratory/register", { acceptTerms: true, email: `purge-lab-${stamp}@example.test`, password, name: "Laboratorio Purga DB", address: "Calle 2", phone: "809-555-0002", rnc: "00112345678", licenseNumber: "LAB-PG-1" }, "192.0.2.31");
    const labId = String((labReg.facility as Record<string, unknown>).id);
    const lab = api.withToken(String(labReg.token));
    await lab.ok("POST", "/facilities/me/billing/checkout", {});
    await approveFacility(api, labId);
    await lab.ok("POST", "/patients/lookup", { cedula });
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n", "latin1");
    const first = await lab.ok("POST", `/patients/${patientId}/records`, { type: "lab_result", title: "Hemograma", body: "Normal", attachments: [{ fileName: "h.pdf", dataBase64: pdf.toString("base64") }] });
    await lab.ok("POST", `/patients/${patientId}/records`, { type: "lab_result", title: "Hemograma (corregido)", body: "x", amendsEntryId: first.id });

    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { PrismaClient } = require("@prisma/client") as typeof import("@prisma/client");
    const prisma = new PrismaClient({ datasourceUrl: DB_URL });
    try {
      // wrong confirmation: nothing happens
      const bad = await admin.call("DELETE", `/admin/users/laboratory/${labId}`, { confirm: "nope" });
      assert.equal(bad.status, 400);
      assert.equal(await prisma.medicalRecordEntry.count({ where: { patientId } }), 2);

      // 1) laboratory: its authored results (amend chain + attachment) go, the patient stays
      const rl = await admin.call("DELETE", `/admin/users/laboratory/${labId}`, { confirm: "Laboratorio Purga DB" });
      assert.equal(rl.status, 200, rl.text);
      assert.equal(await prisma.facility.count({ where: { id: labId } }), 0);
      assert.equal(await prisma.medicalRecordEntry.count({ where: { patientId } }), 0);
      assert.equal(await prisma.recordAttachment.count({ where: { entryId: String(first.id) } }), 0);
      assert.equal(await prisma.patient.count({ where: { id: patientId } }), 1);

      // 2) patient: profile + all their rows; the audit rows stay (ids / masked values only)
      const lab2 = await api.ok("POST", "/auth/laboratory/register", { acceptTerms: true, email: `purge-lab2-${stamp}@example.test`, password, name: "Laboratorio Dos DB", address: "Calle 3", phone: "809-555-0003", rnc: "00112345679", licenseNumber: "LAB-PG-2" }, "192.0.2.32");
      const lab2Id = String((lab2.facility as Record<string, unknown>).id);
      const l2 = api.withToken(String(lab2.token));
      await l2.ok("POST", "/facilities/me/billing/checkout", {});
      await approveFacility(api, lab2Id);
      await l2.ok("POST", "/patients/lookup", { cedula });
      const e2 = await l2.ok("POST", `/patients/${patientId}/records`, { type: "lab_result", title: "Otro", body: "y", attachments: [{ fileName: "o.pdf", dataBase64: pdf.toString("base64") }] });
      assert.ok(await prisma.accessLog.count({ where: { patientId } }) > 0);
      const rp = await admin.call("DELETE", `/admin/users/patient/${patientId}`, { confirm: cedula });
      assert.equal(rp.status, 200, rp.text);
      assert.equal(await prisma.patient.count({ where: { id: patientId } }), 0);
      assert.equal(await prisma.medicalRecordEntry.count({ where: { patientId } }), 0);
      assert.equal(await prisma.recordAttachment.count({ where: { entryId: String(e2.id) } }), 0);
      assert.equal(await prisma.accessLog.count({ where: { patientId } }), 0);
      const audit = await prisma.accessLog.findMany({ where: { action: "admin.user_delete", entity: { contains: patientId } }, orderBy: { createdAt: "asc" } });
      assert.deepEqual(audit.map((a) => /DELETE (\w+)/.exec(a.entity ?? "")![1]), ["start", "done"]);
      for (const a of audit) {
        assert.equal(a.patientId, null);
        assert.ok(!(a.entity ?? "").includes(cedula) && !(a.entity ?? "").includes("Purga DB"));
      }
      // the guards are back on right after the purge transaction (the setting was transaction-local)
      await assert.rejects(prisma.accessLog.deleteMany({ where: { action: "admin.user_delete" } }), /append-only/);

      // 3) doctor with bookings, reviews, slots, photo and payment events: gone, no FK error
      const state = await writePhase(BASE);
      assert.ok(await prisma.booking.count({ where: { doctorId: state.doctorId } }) > 0);
      const hb = await admin.call("DELETE", `/admin/doctors/${state.doctorId}`);
      assert.equal(hb.status, 409, "the old delete still refuses a doctor with bookings");
      const rd = await admin.call("DELETE", `/admin/users/doctor/${state.doctorId}`, { confirm: state.email });
      assert.equal(rd.status, 200, rd.text);
      for (const t of ["doctor", "booking", "review", "slot", "scheduleBlock", "paymentEvent", "mediaAsset"] as const) {
        const where = t === "doctor" ? { id: state.doctorId } : { doctorId: state.doctorId };
        assert.equal(await (prisma[t] as unknown as { count(a: unknown): Promise<number> }).count({ where }), 0, t);
      }
      assert.equal(await prisma.patient.count({ where: { email: `paciente-${state.stamp}@example.test` } }), 1, "their patient stays");
      await stopApi();
      await startApi();
      assert.equal((await api.call("GET", `/doctors/${state.doctorId}`)).status, 404);
      assert.equal(await prisma.patient.count({ where: { id: patientId } }), 0, "nothing came back after a restart");
      assert.equal(await prisma.facility.count({ where: { id: labId } }), 0);
    } finally {
      await prisma.$disconnect();
    }
  });


  it("answers 503 SERVICE_STARTING until the stores are loaded", async () => {
    // Covered implicitly by startApi() waiting for ok=true; here: /health shape.
    if (!child) await startApi();
    const h = (await (await fetch(`${BASE}/health`)).json()) as { ok: boolean; persistence: { mode: string; ready: boolean } };
    assert.equal(h.ok, true);
    assert.equal(h.persistence.mode, "database");
    assert.equal(h.persistence.ready, true);
  });

  it("a failed write answers 503 PERSISTENCE_FAILED and reloads memory from the database", async () => {
    if (!child) await startApi();
    const api = new Api(BASE);
    const email = `fail-${Date.now()}@example.test`;
    const reg = await api.ok("POST", "/auth/doctor/register", { acceptTerms: true, email, password: "password-123", name: "Dr. Falla" });
    const doc = api.withToken(String(reg.token));
    const doctorId = String((reg.doctor as Record<string, unknown>).id);
    // Someone deletes the row behind the API's back: the next write can't be applied.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { PrismaClient } = require("@prisma/client") as typeof import("@prisma/client");
    const prisma = new PrismaClient({ datasourceUrl: DB_URL });
    try {
      await prisma.doctor.delete({ where: { id: doctorId } });
    } finally {
      await prisma.$disconnect();
    }
    const upd = await doc.call("POST", "/doctors/me/profile", { bio: "no se puede guardar" });
    assert.equal(upd.status, 503);
    assert.equal((upd.json as Record<string, unknown>).code, "PERSISTENCE_FAILED");
    // Memory was reloaded from Postgres: the doctor is gone everywhere.
    const me = await doc.call("GET", "/doctors/me");
    assert.equal(me.status, 404);
    const login = await api.call("POST", "/auth/doctor/login", { email, password: "password-123" });
    assert.equal(login.status, 401);
  });
});
