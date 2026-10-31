/** Facturación fase 1 contra Postgres real (TEST_DATABASE_URL): activación, migración retroactiva, idempotencia, aislamiento. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";

const DB_URL = process.env.TEST_DATABASE_URL;
const uid = (p: string) => `${p}-${randomBytes(6).toString("hex")}`;

describe("Facturación F1 (Postgres)", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
  const db = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  let server: Server;
  let base = "";
  let audits: { rows: { action: string; after?: unknown; before?: unknown }[] };
  const D1 = uid("doc"), D2 = uid("doc"), PH = uid("fac"), LAB = uid("fac");
  const PAT = uid("pat"), PAT2 = uid("pat");
  let tok: (sub: string, role: string) => string;

  const entry = (o: Record<string, unknown>) =>
    db.medicalRecordEntry.create({
      data: { id: uid("rec"), patientId: PAT, type: "note", title: "Consulta", body: "texto clínico privado", occurredAt: new Date("2026-02-10T14:00:00Z"), authorType: "doctor", authorId: D1, signedByName: "Dr. X", ...o } as never,
    });
  const call = async (path: string, bearer: string, method = "GET", body?: unknown) => {
    const r = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", "x-drd-csrf": "1", authorization: `Bearer ${bearer}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };

  before(async () => {
    process.env.BILLING_ENABLED = "1";
    process.env.FIELD_ENCRYPTION_KEY ??= "b".repeat(64);
    const { setFactDbForTests } = await import("../facturacion/db");
    setFactDbForTests(db);
    const { setAuditRepositoryForTests } = await import("../auxiliares/audit");
    audits = setAuditRepositoryForTests() as never;
    const { signToken } = await import("../middleware/auth");
    tok = (sub, role) => signToken({ sub, role: role as never, email: `${sub}@x.com` });
    await db.patient.create({ data: { id: PAT, name: "Paciente Prueba", insurances: [{ insurerId: "humano", insurerName: "ARS Humano", plan: "Plan X", policyNumber: "AF-1" }] } as never });
    await db.patient.create({ data: { id: PAT2, name: "Paciente Dos" } as never });
    const { createApp } = await import("../app");
    server = await new Promise((r) => { const s = createApp().listen(0, "127.0.0.1", () => r(s)); });
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  after(async () => {
    server?.close();
    delete process.env.BILLING_ENABLED;
    await db.$disconnect();
  });

  it("activar → migración retroactiva desde 2026-01-01; consulta; CIE-10; seguro copiado del JSON; sin texto libre", async () => {
    const old = await entry({ occurredAt: new Date("2025-12-20T14:00:00Z") });
    const n1 = await entry({ data: { codes: [{ system: "CIE-10", code: "J06.9", display: "x" }, { system: "CIE-10", code: "I10", display: "y" }], diagnosis: "texto libre" } });
    const proc = await entry({ type: "medical_procedure", title: "Sutura simple", occurredAt: new Date("2026-03-01T14:00:00Z") });
    await entry({ type: "prescription", title: "Receta" }); // no se factura al médico
    const d1 = tok(D1, "doctor");
    assert.equal((await call("/facturacion/encuentros", d1)).status, 409); // no activada
    const a = await call("/facturacion/entidad/activar", d1, "POST", {});
    assert.equal(a.status, 201);
    const list = await call("/facturacion/encuentros", d1);
    assert.equal(list.status, 200);
    const encs = list.body.encounters as any[];
    assert.equal(encs.length, 2);
    assert.ok(!encs.some((x) => x.sourceEntryId === old.id), "antes del corte no se migra");
    const c = encs.find((x) => x.sourceEntryId === n1.id);
    assert.equal(c.type, "consulta");
    assert.equal(c.lines[0].description, "Consulta");
    assert.equal(c.dxPrimary, "J06.9");
    assert.deepEqual(c.dxSecondary, ["I10"]);
    assert.equal(c.status, "sin_facturar");
    assert.equal(c.arsId, "humano");
    assert.equal(c.plan, "Plan X");
    assert.equal(c.authorizationStatus, "pendiente");
    assert.ok(!JSON.stringify(c).includes("texto"));
    assert.equal(encs.find((x) => x.sourceEntryId === proc.id).lines[0].description, "Sutura simple");
    assert.deepEqual(encs.map((x) => x.number).sort(), [1, 2]);
    const pj = await db.patient.findUnique({ where: { id: PAT } });
    assert.equal((pj!.insurances as unknown[]).length, 1, "el JSON del paciente queda intacto");
    assert.equal((await db.factPatientInsurance.count({ where: { patientId: PAT } })), 1);
  });

  it("idempotente y concurrente: correr la proyección muchas veces no duplica ni repite números", async () => {
    for (let i = 0; i < 5; i++) await entry({ occurredAt: new Date(`2026-04-0${i + 1}T14:00:00Z`) });
    const { projectEntity } = await import("../facturacion/projection");
    const e = (await db.factBillingEntity.findUnique({ where: { chainKey: `doctor:${D1}` } }))!;
    await Promise.all([projectEntity(e, { db }), projectEntity(e, { db }), projectEntity(e, { db })]);
    await projectEntity(e, { db });
    const rows = await db.factEncounter.findMany({ where: { entityId: e.id } });
    assert.equal(rows.length, 7);
    assert.equal(new Set(rows.map((r) => r.sourceEntryId)).size, 7);
    assert.equal(new Set(rows.map((r) => r.number)).size, 7);
  });

  it("enmienda: original sin facturar → anulado + nuevo encuentro; nunca doble", async () => {
    const orig = await entry({ occurredAt: new Date("2026-05-01T14:00:00Z") });
    await call("/facturacion/encuentros", tok(D1, "doctor"));
    await entry({ occurredAt: new Date("2026-05-01T15:00:00Z"), amendsEntryId: orig.id });
    const list = (await call("/facturacion/encuentros?desde=2026-05-01&hasta=2026-05-01", tok(D1, "doctor"))).body.encounters as any[];
    assert.equal(list.length, 2);
    assert.equal(list.find((x) => x.sourceEntryId === orig.id).status, "anulado");
    assert.equal(list.filter((x) => x.status === "sin_facturar").length, 1);
  });

  it("farmacia: receta despachada con cantidad (PrismaRecordRepository.fulfill) → líneas por medicamento", async () => {
    const rx = await entry({ type: "prescription", title: "Receta", occurredAt: new Date("2026-06-01T14:00:00Z"), data: { medications: [{ name: "Amoxicilina", concentration: "500 mg" }, { name: "Ibuprofeno" }] } });
    const { PrismaRecordRepository } = await import("../data/recordStore");
    const repo = new PrismaRecordRepository(db as never);
    await repo.fulfill(rx.id, { facilityId: PH, name: "Farmacia Prueba", at: "2026-06-02T14:00:00.000Z", quantities: [{ index: 0, quantity: 21 }] }, { actorType: "pharmacy", actorId: PH, patientId: PAT, action: "record_fulfilled", entity: rx.id } as never).catch((e) => {
      throw new Error(`fulfill: ${(e as Error).message} ${(e as any).code} ${String(e).slice(0,400)}`);
    });
    assert.equal(await db.dispenseQuantity.count({ where: { entryId: rx.id } }), 1);
    const ph = tok(PH, "pharmacy");
    assert.equal((await call("/facturacion/entidad/activar", ph, "POST", {})).status, 201);
    const encs = (await call("/facturacion/encuentros", ph)).body.encounters as any[];
    assert.equal(encs.length, 1);
    assert.equal(encs[0].type, "farmacia");
    assert.deepEqual(encs[0].lines.map((l: any) => [l.description, l.quantity, l.quantityRecorded]), [["Amoxicilina 500 mg", 21, true], ["Ibuprofeno", 1, false]]);
  });

  it("laboratorio: orden completada → una línea por prueba", async () => {
    await entry({ type: "lab_order", title: "Orden", data: { tests: [{ name: "Hemograma" }, { name: "Glicemia" }] }, fulfilledAt: new Date("2026-06-03T14:00:00Z"), fulfilledByFacilityId: LAB, fulfilledByName: "Lab" });
    const lb = tok(LAB, "laboratory");
    await call("/facturacion/entidad/activar", lb, "POST", {});
    const encs = (await call("/facturacion/encuentros", lb)).body.encounters as any[];
    assert.deepEqual(encs[0].lines.map((l: any) => l.description), ["Hemograma", "Glicemia"]);
  });

  it("aislamiento multi-entidad: otro médico no ve ni abre encuentros ajenos", async () => {
    const d2 = tok(D2, "doctor");
    await call("/facturacion/entidad/activar", d2, "POST", {});
    const mine = (await call("/facturacion/encuentros", tok(D1, "doctor"))).body.encounters as any[];
    assert.equal(((await call("/facturacion/encuentros", d2)).body.encounters as any[]).length, 0);
    assert.equal((await call(`/facturacion/encuentros/${mine[0].id}`, d2)).status, 404);
    assert.equal((await call(`/facturacion/encuentros/${mine[0].id}`, tok(D1, "doctor"))).status, 200);
  });

  it("entidad: RNC/cédula validados; solo dueño; auditoría sin PII", async () => {
    const d1 = tok(D1, "doctor");
    assert.equal((await call("/facturacion/entidad", d1, "PATCH", { rnc: "12" })).status, 400);
    const ok = await call("/facturacion/entidad", d1, "PATCH", { rnc: "101-00000-1", cedula: "001-1234567-8", name: "Consultorio Dr. X" });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.entity.rnc, "101000001");
    assert.equal((await call("/facturacion/ars/humano/codigo-prestador", d1, "PUT", { code: "PREST-1" })).body.providerCode, "PREST-1");
    assert.equal((await call("/facturacion/ars/inventada/codigo-prestador", d1, "PUT", { code: "x" })).status, 400);
    const dump = JSON.stringify(audits.rows.filter((r) => r.action.startsWith("fact.")));
    assert.ok(dump.includes("fact.entidad.activada"));
    for (const pii of ["Paciente Prueba", "00112345678", "texto clínico", "Consultorio Dr. X"]) assert.ok(!dump.includes(pii), pii);
  });
});
