/** Fase 3B contra Postgres: confirmar uno y en lote, snapshot inmutable de precios, bloqueos, carreras, diagnósticos, auditoría sin PII. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";

const DB_URL = process.env.TEST_DATABASE_URL;
const uid = (p: string) => `${p}-${randomBytes(6).toString("hex")}`;

describe("Facturación F3B (Postgres)", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
  const db = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  let server: Server;
  let base = "";
  let audits: { rows: { action: string; after?: unknown; before?: unknown }[] };
  const D1 = uid("doc"), D2 = uid("doc");
  let d1 = "", d2 = "", entityId = "";
  const svc: Record<string, string> = {};
  const call = async (path: string, bearer: string, method = "GET", body?: unknown) => {
    const r = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", "x-drd-csrf": "1", authorization: `Bearer ${bearer}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  let n = 1000;
  const enc = async (patientId: string, date: string, lines: { description: string; serviceId?: string; quantity?: number }[]) =>
    (await db.factEncounter.create({
      data: { entityId, number: n++, patientId, professionalId: D1, serviceDate: new Date(`${date}T12:00:00-04:00`), type: "consulta", sourceKind: "test", sourceEntryId: uid("e"),
        lines: { create: lines.map((l, i) => ({ position: i, kind: "consulta", description: l.description, quantity: l.quantity ?? 1, serviceId: l.serviceId ?? null })) } },
    })).id;
  const tariff = async (plan: string, validFrom: string, rows: string[][]) => {
    const fileBase64 = Buffer.from([["Código", "Descripción", "Tarifa", "% Cobertura", "Copago", "Autorización"], ...rows].map((r) => r.join(",")).join("\n")).toString("base64");
    const up = await call("/facturacion/tarifarios/importar", d1, "POST", { arsId: "humano", plan, fileName: "t.csv", fileBase64 });
    assert.equal(up.body.analysis.summary.ok, rows.length, JSON.stringify(up.body.analysis.rows.map((r: any) => r.error ?? r.status)));
    assert.equal((await call(`/facturacion/tarifarios/importaciones/${up.body.import.id}/aplicar`, d1, "POST", { validFrom })).status, 200);
  };
  const pol = (patientId: string, o: { plan?: string; validTo?: string } = {}) =>
    db.factPatientInsurance.create({ data: { patientId, arsId: "humano", arsName: "ARS Humano", plan: o.plan ?? null, validTo: o.validTo ? new Date(o.validTo) : null } });

  before(async () => {
    process.env.BILLING_ENABLED = "1";
    process.env.FIELD_ENCRYPTION_KEY ??= "b".repeat(64);
    const { setFactDbForTests } = await import("../facturacion/db");
    setFactDbForTests(db);
    const { setAuditRepositoryForTests } = await import("../auxiliares/audit");
    audits = setAuditRepositoryForTests() as never;
    const { signToken } = await import("../middleware/auth");
    const tok = (sub: string) => signToken({ sub, role: "doctor", email: `${sub}@x.com` });
    const { createApp } = await import("../app");
    server = await new Promise((r) => { const s = createApp().listen(0, "127.0.0.1", () => r(s)); });
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    d1 = tok(D1); d2 = tok(D2);
    entityId = (await call("/facturacion/entidad/activar", d1, "POST", {})).body.entity.id;
    await call("/facturacion/entidad/activar", d2, "POST", {});
    svc.c = (await call("/facturacion/servicios", d1, "POST", { code: "C1", description: "Consulta general", particularPrice: "1,000.00" })).body.service.id;
    svc.e = (await call("/facturacion/servicios", d1, "POST", { code: "E1", description: "Electrocardiograma", particularPrice: "800.00" })).body.service.id;
    svc.s = (await call("/facturacion/servicios", d1, "POST", { code: "S1", description: "Sonografía" })).body.service.id;
    await tariff("", "2026-01-01", [["C1", "Consulta", "1500.00", "80", "", ""], ["E1", "ECG", "2000.00", "100", "200.00", "Sí"]]);
    await tariff("", "2026-06-01", [["C1", "Consulta", "1600.00", "80", "", ""], ["E1", "ECG", "2000.00", "100", "200.00", "Sí"]]);
    await tariff("ORO", "2026-01-01", [["C1", "Consulta", "1500.00", "90", "", ""]]);
  });
  after(async () => {
    server?.close();
    delete process.env.BILLING_ENABLED;
    await db.$disconnect();
  });

  it("lista precalculada: totales y avisos por encuentro sin abrir el detalle", async () => {
    const p = uid("pat"); await pol(p);
    const a = await enc(p, "2026-03-10", [{ description: "Consulta general" }]);
    const r = await call(`/facturacion/encuentros?paciente=${p}`, d1);
    const row = r.body.encounters.find((x: any) => x.id === a);
    assert.deepEqual([row.calculo.cubreArsCents, row.calculo.pacientePagaCents, row.calculo.confirmable, row.calculo.snapshot], [120000, 30000, true, false]);
  });

  it("confirmar: snapshot de precios en cargos; cambiar tarifario después NO cambia lo confirmado; idempotente; inmutable en BD", async () => {
    const p = uid("pat"); await pol(p);
    const a = await enc(p, "2026-08-10", [{ description: "Consulta general" }, { description: "ECG", serviceId: svc.e }]);
    const r = await call(`/facturacion/encuentros/${a}/confirmar`, d1, "POST", {});
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.charges, r.body.cubreArsCents, r.body.pacientePagaCents], [2, 128000 + 180000, 32000 + 20000]);
    const ch = await db.factCharge.findMany({ where: { encounterId: a }, orderBy: { position: "asc" } });
    assert.deepEqual(ch.map((c) => [c.unitCents, c.coverageBp, c.copayCents, c.source, c.mode, c.requiresAuth]), [[160000, 8000, 0, "tarifario", "ars", false], [200000, 10000, 20000, "tarifario", "ars", true]]);
    assert.ok(ch.every((c) => c.tariffVersionId && c.confirmedBy === `doctor:${D1}`));
    await tariff("", "2026-08-01", [["C1", "Consulta", "9999.00", "10", "", ""]]);
    const d = await call(`/facturacion/encuentros/${a}`, d1);
    assert.deepEqual([d.body.encounter.status, d.body.resumen.snapshot, d.body.resumen.cubreArsCents, d.body.charges.length], ["confirmado", true, 308000, 2]);
    assert.equal(d.body.resumen.claimable, false, "falta autorización: no apto para lote de reclamo");
    assert.equal((await call(`/facturacion/encuentros/${a}/confirmar`, d1, "POST", {})).body.code, "YA_CONFIRMADO");
    assert.equal(await db.factCharge.count({ where: { encounterId: a } }), 2);
    await assert.rejects(db.factCharge.updateMany({ where: { encounterId: a }, data: { unitCents: 1 } }), /inmutable/);
    await assert.rejects(db.factCharge.deleteMany({ where: { encounterId: a } }), /inmutable/);
    assert.equal((await call(`/facturacion/encuentros/${a}/lineas/${ch[0].lineId}`, d1, "PATCH", { serviceId: null })).status, 409);
    const au = audits.rows.filter((x) => x.action === "fact.encuentro.confirmado").at(-1)!;
    assert.ok(!JSON.stringify(au).includes(p), "sin ids de paciente en el payload");
  });

  it("bloqueado (sin tarifa) no se confirma; lote de 10 confirma 10 y omite el bloqueado, en < 60 s", async () => {
    const blocked = await enc(uid("pat"), "2026-03-10", [{ description: "Sonografía", serviceId: svc.s }]);
    const b = await call(`/facturacion/encuentros/${blocked}/confirmar`, d1, "POST", {});
    assert.deepEqual([b.status, b.body.code, b.body.flags], [409, "BLOQUEADO", ["sin_tarifa"]]);
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) { const p = uid("pat"); await pol(p); ids.push(await enc(p, "2026-03-11", [{ description: "Consulta general" }])); }
    const t0 = Date.now();
    const r = await call("/facturacion/encuentros/confirmar-lote", d1, "POST", { ids: [...ids, blocked, ids[0]] });
    assert.ok(Date.now() - t0 < 60_000);
    assert.equal(r.body.confirmed, 10);
    assert.deepEqual(r.body.results.filter((x: any) => !x.ok).map((x: any) => x.code), ["BLOQUEADO"]);
    assert.equal(await db.factEncounter.count({ where: { id: { in: ids }, status: "confirmado" } }), 10);
    assert.equal(await db.factCharge.count({ where: { encounterId: { in: ids } } }), 10);
  });

  it("concurrencia: dos confirmaciones simultáneas → un solo juego de cargos", async () => {
    const p = uid("pat"); await pol(p);
    const a = await enc(p, "2026-03-10", [{ description: "Consulta general" }]);
    const rs = await Promise.all(Array.from({ length: 5 }, () => call(`/facturacion/encuentros/${a}/confirmar`, d1, "POST", {})));
    assert.equal(rs.filter((x) => x.status === 200).length, 1);
    assert.equal(await db.factCharge.count({ where: { encounterId: a } }), 1);
  });

  it("diagnósticos editables antes de confirmar (validados contra CIE-10); aislamiento entre entidades", async () => {
    await db.factIcd10Code.upsert({ where: { code: "Z00.0" }, create: { code: "Z00.0", description: "Examen médico general", source: "test" }, update: {} });
    const a = await enc(uid("pat"), "2026-03-10", [{ description: "Consulta general" }]);
    assert.equal((await call(`/facturacion/encuentros/${a}`, d1, "PATCH", { dxPrimary: "QQQ.9" })).body.code, "CIE10_INVALIDO");
    assert.equal((await call(`/facturacion/encuentros/${a}`, d1, "PATCH", { dxPrimary: "z00.0", dxSecondary: [] })).body.encounter.dxPrimary, "Z00.0");
    assert.equal((await call(`/facturacion/encuentros/${a}/confirmar`, d2, "POST", {})).status, 404);
    const r = await call("/facturacion/encuentros/confirmar-lote", d2, "POST", { ids: [a] });
    assert.deepEqual(r.body.results.map((x: any) => x.code), ["NOT_FOUND"]);
  });
});
