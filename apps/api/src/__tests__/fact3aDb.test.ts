/** Fase 3A contra Postgres: tarifario vigente por fecha/plan, particular, autorización, tarifa manual con motivo, inmutabilidad, aislamiento, auditoría sin PII. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";

const DB_URL = process.env.TEST_DATABASE_URL;
const uid = (p: string) => `${p}-${randomBytes(6).toString("hex")}`;

describe("Facturación F3A (Postgres)", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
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

  it("ARS: versión vigente según fecha del encuentro; línea sin vínculo se empareja por descripción exacta; plan específico gana", async () => {
    const p = uid("pat");
    await pol(p);
    const a = await enc(p, "2026-03-10", [{ description: "Consulta general" }]);
    let r = await call(`/facturacion/encuentros/${a}`, d1);
    assert.deepEqual([r.body.calculo.mode, r.body.calculo.tarifaCents, r.body.calculo.cubreArsCents, r.body.calculo.pacientePagaCents, r.body.calculo.confirmable], ["ars", 150000, 120000, 30000, true]);
    const b = await enc(p, "2026-07-10", [{ description: "Consulta general" }]);
    assert.equal((await call(`/facturacion/encuentros/${b}/calculo`, d1)).body.calculo.tarifaCents, 160000);
    const p2 = uid("pat");
    await pol(p2, { plan: "ORO" });
    const c = await enc(p2, "2026-03-10", [{ description: "Consulta general" }, { description: "ECG", serviceId: svc.e }]);
    r = await call(`/facturacion/encuentros/${c}/calculo`, d1);
    assert.deepEqual(r.body.calculo.lines.map((l: any) => [l.cubreArsCents, l.flags]), [[135000, []], [0, ["sin_tarifa"]]]);
    assert.equal(r.body.calculo.confirmable, false);
  });

  it("sin tarifa → tarifa manual exige motivo; luego confirmable; auditoría sin el texto del motivo", async () => {
    const p = uid("pat");
    await pol(p);
    const a = await enc(p, "2026-03-10", [{ description: "Sonografía", serviceId: svc.s }]);
    const line = (await db.factEncounterLine.findFirstOrThrow({ where: { encounterId: a } })).id;
    assert.equal((await call(`/facturacion/encuentros/${a}/lineas/${line}`, d1, "PATCH", { manual: { price: "3000.00", coverage: "70" } })).body.code, "MOTIVO_REQUERIDO");
    const r = await call(`/facturacion/encuentros/${a}/lineas/${line}`, d1, "PATCH", { manual: { price: "3,000.00", coverage: "70", reason: "Tarifa acordada con Juan Pérez" } });
    assert.deepEqual([r.body.calculo.cubreArsCents, r.body.calculo.pacientePagaCents, r.body.calculo.confirmable, r.body.calculo.lines[0].source], [210000, 90000, true, "manual"]);
    const au = audits.rows.filter((x) => x.action === "fact.linea.ajustada").at(-1)!;
    assert.ok(!JSON.stringify(au).includes("Juan"), "motivo no va a auditoría");
    assert.equal((au.after as any).manualPriceCents, 300000);
  });

  it("autorización: confirmable pero no apto para lote hasta número o 'no requerida'", async () => {
    const p = uid("pat");
    await pol(p);
    const a = await enc(p, "2026-03-10", [{ description: "ECG", serviceId: svc.e }]);
    let c = (await call(`/facturacion/encuentros/${a}/calculo`, d1)).body.calculo;
    assert.deepEqual([c.cubreArsCents, c.pacientePagaCents, c.flags, c.confirmable, c.claimable], [180000, 20000, ["falta_autorizacion"], true, false]);
    c = (await call(`/facturacion/encuentros/${a}`, d1, "PATCH", { authorizationNumber: "AUT-77" })).body.calculo;
    assert.deepEqual([c.flags, c.claimable], [[], true]);
    assert.equal((await db.factEncounter.findUniqueOrThrow({ where: { id: a } })).authorizationStatus, "obtenida");
  });

  it("particular: sin seguro usa precio particular; seguro vencido bloquea hasta facturar como particular", async () => {
    const a = await enc(uid("pat"), "2026-03-10", [{ description: "Consulta general" }]);
    let c = (await call(`/facturacion/encuentros/${a}/calculo`, d1)).body.calculo;
    assert.deepEqual([c.mode, c.cubreArsCents, c.pacientePagaCents], ["particular", 0, 100000]);
    const p = uid("pat");
    await pol(p, { validTo: "2026-02-01" });
    const b = await enc(p, "2026-03-10", [{ description: "Consulta general" }]);
    c = (await call(`/facturacion/encuentros/${b}/calculo`, d1)).body.calculo;
    assert.deepEqual([c.flags, c.confirmable], [["seguro_vencido"], false]);
    c = (await call(`/facturacion/encuentros/${b}`, d1, "PATCH", { billAs: "particular" })).body.calculo;
    assert.deepEqual([c.mode, c.pacientePagaCents, c.confirmable], ["particular", 100000, true]);
  });

  it("inmutable tras confirmar; aislamiento entre entidades", async () => {
    const a = await enc(uid("pat"), "2026-03-10", [{ description: "Consulta general" }]);
    assert.equal((await call(`/facturacion/encuentros/${a}/calculo`, d2)).status, 404);
    assert.equal((await call(`/facturacion/encuentros/${a}`, d2, "PATCH", { billAs: "particular" })).status, 404);
    await db.factEncounter.update({ where: { id: a }, data: { status: "confirmado" } });
    assert.equal((await call(`/facturacion/encuentros/${a}`, d1, "PATCH", { billAs: "particular" })).status, 409);
  });
});
