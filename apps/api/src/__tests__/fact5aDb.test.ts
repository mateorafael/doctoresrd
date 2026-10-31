/** Fase 5A contra Postgres: comprobantes al confirmar, aceptación, rechazo/reemisión, timeout+reintento sin duplicar, nota de crédito, anulación, aislamiento. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";

const DB_URL = process.env.TEST_DATABASE_URL;
const uid = (p: string) => `${p}-${randomBytes(6).toString("hex")}`;

describe("Facturación F5A (Postgres)", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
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
  const confirmed = async (date = "2026-03-10") => {
    const p = uid("pat"); await pol(p);
    const a = await enc(p, date, [{ description: "Consulta general" }]); // 1500 al 80% → ARS 1200 / paciente 300
    assert.equal((await call(`/facturacion/encuentros/${a}/confirmar`, d1, "POST", {})).status, 200);
    return a;
  };
  const st = async (a: string) => (await call(`/facturacion/encuentros/${a}/cobros`, d1)).body;
  const docs = async (a: string) => (await call(`/facturacion/comprobantes?encuentro=${a}`, d1)).body.docs as any[];
  let mock: any, svcMod: any;
  before(async () => {
    const p = await import("../facturacion/fiscal/provider");
    mock = new p.MockFiscalProvider(); p.setFiscalProviderForTests(mock);
    svcMod = await import("../facturacion/fiscal/service");
  });
  const later = (min: number) => new Date(Date.now() + min * 60_000);

  it("sin tipo/secuencia configurados: queda pendiente_envio con alerta de configuración; al configurar se acepta", async () => {
    const a = await confirmed();
    const ds = await docs(a);
    assert.deepEqual(ds.map((d) => [d.recipient, d.amountCents, d.status]).sort(), [["ars", 120000, "pendiente_envio"], ["paciente", 30000, "pendiente_envio"]]);
    await svcMod.sweepFiscal(db, later(1));
    assert.equal((await docs(a))[0].lastError, "TIPO_ECF_SIN_CONFIGURAR");
    assert.ok((await call("/facturacion/comprobantes/alertas", d1)).body.configuracionPendiente >= 2);
    assert.equal((await call("/facturacion/entidad/ajustes", d1, "PATCH", { ecfTipoPaciente: "XX" })).status, 400);
    assert.equal((await call("/facturacion/entidad/ajustes", d1, "PATCH", { ecfTipoPaciente: "32", ecfTipoArs: "31", ecfTipoNotaCredito: "34", arsRnc: { humano: "101-00000-1" } })).status, 200);
    for (const t of ["31", "32", "34"]) assert.equal((await call(`/facturacion/secuencias/${t}`, d1, "PUT", { desde: "1", hasta: "1000" })).status, 200);
    assert.equal((await call(`/facturacion/secuencias/31`, d2, "PUT", { desde: "1", hasta: "1000" })).status, 200); // otra entidad, su propia secuencia
    for (const d of await docs(a)) assert.equal(await svcMod.processDoc(db, d.id, later(120)), "aceptado");
    const out = await docs(a);
    assert.ok(out.every((d) => d.status === "aceptado" && /^E3[12]\d{10}$/.test(d.encf)));
    const det = (await call(`/facturacion/comprobantes/${out[0].id}`, d1)).body;
    assert.deepEqual(det.events.map((e: any) => e.to), ["pendiente_envio", "aceptado"]);
    assert.equal(det.doc.idempotencyKey, undefined);
    assert.equal((await call(`/facturacion/comprobantes/${out[0].id}`, d2)).status, 404); // aislamiento
  });

  it("timeout: se recibe pero sin respuesta → reintento con backoff no duplica (emisiones = 1)", async () => {
    const a = await confirmed();
    const pac = (await docs(a)).find((d) => d.recipient === "paciente");
    const before0 = mock.emissions;
    mock.script.push("timeout");
    assert.equal(await svcMod.processDoc(db, pac.id, later(1)), "retry");
    let d = (await docs(a)).find((x) => x.id === pac.id);
    assert.deepEqual([d.status, d.attempts, d.lastError], ["pendiente_envio", 1, "TIMEOUT"]);
    const encf = d.encf;
    assert.equal(await svcMod.processDoc(db, pac.id, later(1)), "skip"); // backoff aún no vence
    assert.equal(await svcMod.processDoc(db, pac.id, later(3)), "aceptado");
    d = (await docs(a)).find((x) => x.id === pac.id);
    assert.equal(d.encf, encf); // mismo e-NCF = clave de idempotencia
    assert.equal(mock.emissions - before0, 1);
    // dos barridos concurrentes no procesan doble
    const ars = (await docs(a)).find((x) => x.recipient === "ars");
    const r = await Promise.all([svcMod.processDoc(db, ars.id, later(5)), svcMod.processDoc(db, ars.id, later(5))]);
    assert.deepEqual(r.sort(), ["aceptado", "skip"]);
    assert.equal(mock.emissions - before0, 2);
  });

  it("rechazo → reemisión con datos corregidos (historial conservado); anular solo no aceptados; solo propietario", async () => {
    const a = await confirmed();
    const pac = (await docs(a)).find((d) => d.recipient === "paciente");
    mock.script.push("rechazado");
    assert.equal(await svcMod.processDoc(db, pac.id, later(1)), "rechazado");
    assert.equal((await call("/facturacion/comprobantes/alertas", d1)).body.rechazados >= 1, true);
    assert.equal((await call(`/facturacion/comprobantes/${pac.id}/reemitir`, d1, "POST", { buyerTaxId: "123" })).status, 400);
    const re = await call(`/facturacion/comprobantes/${pac.id}/reemitir`, d1, "POST", { buyerTaxId: "001-0000000-1", buyerName: "Nombre Corregido" });
    assert.equal(re.status, 201);
    assert.equal((await call(`/facturacion/comprobantes/${pac.id}/reemitir`, d1, "POST", {})).body.code, "YA_REEMITIDO");
    const det = (await call(`/facturacion/comprobantes/${pac.id}`, d1)).body;
    assert.equal(det.replacedBy.id, re.body.doc.id);
    assert.equal(det.doc.status, "rechazado");
    assert.equal(await svcMod.processDoc(db, re.body.doc.id, later(1)), "aceptado");
    assert.equal((await call(`/facturacion/comprobantes/${re.body.doc.id}/anular`, d1, "POST", {})).body.code, "NO_ANULABLE");
    const ars = (await docs(a)).find((d) => d.recipient === "ars");
    assert.equal((await call(`/facturacion/comprobantes/${ars.id}/anular`, d1, "POST", {})).status, 200);
    // auditoría: solo IDs (sin nombre ni cédula)
    const txt = JSON.stringify(audits.rows);
    assert.ok(!txt.includes("Nombre Corregido") && !txt.includes("00100000001"));
  });

  it("nota de crédito: solo sobre aceptado, no excede, reduce lo cobrable", async () => {
    const a = await confirmed();
    const ars = (await docs(a)).find((d) => d.recipient === "ars");
    assert.equal((await call(`/facturacion/comprobantes/${ars.id}/nota-credito`, d1, "POST", { amount: "100.00", reason: "x" })).body.code, "NO_ACEPTADO");
    await svcMod.processDoc(db, ars.id, later(1));
    assert.equal((await call(`/facturacion/comprobantes/${ars.id}/nota-credito`, d1, "POST", { amount: "1300.00", reason: "x" })).body.code, "EXCEDE_COMPROBANTE");
    const nc = await call(`/facturacion/comprobantes/${ars.id}/nota-credito`, d1, "POST", { amount: "200.00", reason: "Ajuste" });
    assert.equal(nc.status, 201);
    assert.equal((await st(a)).ledger.arsPendienteCents, 100000);
    assert.equal(await svcMod.processDoc(db, nc.body.doc.id, later(1)), "aceptado");
    assert.match((await docs(a)).find((d) => d.id === nc.body.doc.id).encf, /^E34\d{10}$/);
  });

  it("backfill: encuentro confirmado sin comprobantes recibe los suyos una sola vez", async () => {
    const a = await confirmed();
    await db.factFiscalEvent.deleteMany({ where: { doc: { encounterId: a } } });
    await db.factFiscalDoc.deleteMany({ where: { encounterId: a } });
    await svcMod.backfillDocs(db, entityId);
    await svcMod.backfillDocs(db, entityId);
    assert.equal((await docs(a)).length, 2);
  });
});
