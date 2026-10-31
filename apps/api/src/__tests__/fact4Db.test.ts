/** Fase 4 contra Postgres: reclamo de confirmado a pagado con glosa parcial, CxC, recordatorios, aislamiento, auditoría sin texto libre. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";

const DB_URL = process.env.TEST_DATABASE_URL;
const uid = (p: string) => `${p}-${randomBytes(6).toString("hex")}`;

describe("Facturación F4 (Postgres)", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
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

  it("reclamo completo: confirmado → enviado_ars → glosa parcial (rojo) → reclamada → pagado (verde), con historial", async () => {
    const a = await confirmed();
    assert.deepEqual([(await st(a)).ledger.status, (await st(a)).ledger.color], ["confirmado", "ambar"]);
    assert.equal((await call(`/facturacion/encuentros/${a}/pagos`, d1, "POST", { payer: "paciente", method: "efectivo", amount: "300.00", paidAt: "2026-03-10", reference: "R-1" })).status, 201);
    assert.equal((await call(`/facturacion/encuentros/${a}/pagos`, d1, "POST", { payer: "paciente", method: "efectivo", amount: "1.00", paidAt: "2026-03-10" })).body.code, "EXCEDE_SALDO");
    assert.equal((await call(`/facturacion/encuentros/${a}/enviado`, d1, "POST", { sentAt: "2026-03-15", channel: "portal", reference: "ENV-9" })).status, 200);
    assert.equal((await st(a)).ledger.status, "pagado_parcial");
    // ARS paga menos sin motivo → rechazado
    const noReason = await call(`/facturacion/encuentros/${a}/pagos`, d1, "POST", { payer: "ars", method: "transferencia", amount: "1000.00", paidAt: "2026-04-20", batch: "L-55" });
    assert.equal(noReason.body.code, "MOTIVO_GLOSA");
    const pay = await call(`/facturacion/encuentros/${a}/pagos`, d1, "POST", { payer: "ars", method: "transferencia", amount: "1000.00", paidAt: "2026-04-20", batch: "L-55", glosaReason: "Texto privado del motivo" });
    assert.equal(pay.status, 201);
    assert.equal(pay.body.glosa.amountCents, 20000);
    let s = await st(a);
    assert.deepEqual([s.ledger.status, s.ledger.color, s.ledger.glosaAbiertaCents, s.ledger.arsPendienteCents], ["glosado", "rojo", 20000, 20000]);
    const gid = s.glosas[0].id;
    // no se puede cobrar la glosa abierta hasta reclamarla
    assert.equal((await call(`/facturacion/encuentros/${a}/pagos`, d1, "POST", { payer: "ars", method: "transferencia", amount: "200.00", paidAt: "2026-04-21" })).body.code, "EXCEDE_SALDO");
    assert.equal((await call(`/facturacion/glosas/${gid}/estado`, d1, "POST", { status: "reclamada", note: "reenviado" })).status, 200);
    assert.equal((await st(a)).ledger.color, "ambar");
    assert.equal((await call(`/facturacion/glosas/${gid}/estado`, d1, "POST", { status: "reclamada" })).body.code, "TRANSICION_INVALIDA");
    assert.equal((await call(`/facturacion/encuentros/${a}/pagos`, d1, "POST", { payer: "ars", method: "transferencia", amount: "200.00", paidAt: "2026-05-02", batch: "L-60" })).status, 201);
    s = await st(a);
    assert.deepEqual([s.ledger.status, s.ledger.color], ["pagado", "verde"]);
    assert.deepEqual(s.glosas[0].events.map((e: any) => e.toStatus), ["abierta", "reclamada"]);
    assert.equal((await db.factEncounter.findUnique({ where: { id: a } }))!.status, "pagado");
    // auditoría: IDs y montos, nunca el motivo
    const acts = audits.rows.filter((r) => r.action.startsWith("fact.pago") || r.action.startsWith("fact.glosa") || r.action.startsWith("fact.reclamo"));
    assert.ok(acts.length >= 5);
    assert.ok(!JSON.stringify(audits.rows).includes("Texto privado"));
  });

  it("glosa aceptada sale de la CxC; sin confirmar no admite pagos; aislamiento entre entidades", async () => {
    const a = await confirmed();
    await call(`/facturacion/encuentros/${a}/pagos`, d1, "POST", { payer: "paciente", method: "tarjeta", amount: "300.00", paidAt: "2026-03-10" });
    const g = (await call(`/facturacion/encuentros/${a}/pagos`, d1, "POST", { payer: "ars", method: "cheque", amount: "0", paidAt: "2026-04-01", glosaReason: "x" })).body.glosa.id;
    assert.equal((await call(`/facturacion/glosas/${g}/estado`, d1, "POST", { status: "aceptada" })).body.ledger.status, "pagado");
    const p = uid("pat"); await pol(p);
    const b = await enc(p, "2026-03-11", [{ description: "Consulta general" }]);
    assert.equal((await call(`/facturacion/encuentros/${b}/pagos`, d1, "POST", { payer: "paciente", method: "efectivo", amount: "10", paidAt: "2026-03-11" })).body.code, "NO_CONFIRMADO");
    assert.equal((await call(`/facturacion/encuentros/${a}/cobros`, d2)).status, 404);
    assert.equal((await call(`/facturacion/glosas/${g}/estado`, d2, "POST", { status: "anulada" })).status, 404);
    assert.equal((await call(`/facturacion/encuentros/${a}/enviado`, d2, "POST", { sentAt: "2026-03-15", channel: "portal" })).status, 404);
  });

  it("CxC por ARS con antigüedad y recordatorios configurables", async () => {
    const old = await confirmed("2026-01-05");
    await call(`/facturacion/encuentros/${old}/enviado`, d1, "POST", { sentAt: "2026-01-10", channel: "correo" });
    const fresh = await confirmed("2026-03-01");
    await db.factEncounter.update({ where: { id: fresh }, data: { confirmedAt: new Date("2026-03-01T12:00:00Z") } });
    const r = await call(`/facturacion/cxc?corte=2026-03-20`, d1);
    const h = r.body.rows.find((x: any) => x.key === "humano");
    assert.ok(h["61-90"] >= 120000 && h["0-30"] >= 120000, JSON.stringify(h));
    assert.ok(r.body.rows.find((x: any) => x.key === "pacientes").total >= 60000);
    assert.equal((await call(`/facturacion/entidad/ajustes`, d1, "PATCH", { recordatorioEnvioDias: 0 })).status, 400);
    assert.equal((await call(`/facturacion/entidad/ajustes`, d1, "PATCH", { recordatorioEnvioDias: 3, recordatorioCobroDias: 30 })).body.settings.recordatorioCobroDias, 30);
    const rem = (await call(`/facturacion/recordatorios`, d1)).body;
    assert.ok(rem.porEnviar.some((x: any) => x.id === fresh));
    assert.ok(rem.porCobrar.some((x: any) => x.id === old));
    assert.equal((await call(`/facturacion/encuentros?estado=enviado_ars`, d1)).body.encounters.find((x: any) => x.id === old).cobro.color, "ambar");
  });
});
