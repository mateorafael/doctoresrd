/** Fase 7 contra Postgres: dashboard por vista, Excel mensual (hojas DGII) y job del día 1; conciliación dashboard = Excel = comprobantes aceptados. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";

const DB_URL = process.env.TEST_DATABASE_URL;
const uid = (p: string) => `${p}-${randomBytes(6).toString("hex")}`;

describe("Facturación F7 (Postgres)", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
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
    assert.equal((await call("/facturacion/entidad/ajustes", d1, "PATCH", { ecfTipoPaciente: "32", ecfTipoArs: "31", ecfTipoNotaCredito: "34", arsRnc: { humano: "101-00000-1" } })).status, 200);
    for (const t of ["31", "32", "34"]) assert.equal((await call(`/facturacion/secuencias/${t}`, d1, "PUT", { desde: "1", hasta: "100000" })).status, 200);
    const p = await import("../facturacion/fiscal/provider");
    p.setFiscalProviderForTests(new p.MockFiscalProvider());
    svcMod = await import("../facturacion/fiscal/service");
  });
  let svcMod: any;
  after(async () => {
    server?.close();
    delete process.env.BILLING_ENABLED;
    await db.$disconnect();
  });
  const later = (min: number) => new Date(Date.now() + min * 60_000);
  const ars = async (dx?: string) => {
    const pid = uid("pat"); await pol(pid);
    const a = await enc(pid, "2026-03-10", [{ description: "Consulta general", serviceId: svc.c }]);
    if (dx) await db.factEncounter.update({ where: { id: a }, data: { dxPrimary: dx } });
    return a;
  };
  const confirmAccept = async (a: string) => {
    assert.equal((await call(`/facturacion/encuentros/${a}/confirmar`, d1, "POST", {})).status, 200);
    for (const d of await db.factFiscalDoc.findMany({ where: { encounterId: a } })) assert.equal(await svcMod.processDoc(db, d.id, later(1)), "aceptado");
  };
  const cell = (rows: string[][], label: string) => Number(rows.find((r) => r[0] === label)?.[1]);
  const bin = async (path: string, bearer = d1) => { const r = await fetch(`${base}${path}`, { headers: { authorization: `Bearer ${bearer}` } }); return { status: r.status, type: r.headers.get("content-type"), buf: Buffer.from(await r.arrayBuffer()) }; };

  it("dashboard por vista + Excel mensual: conciliación dashboard = Excel = comprobantes aceptados; aislamiento; auditoría sin PII", async () => {
    const encs = [await ars("J06.9"), await ars("J06.9"), await ars("I10")];
    encs.push(await enc(uid("pat"), "2026-03-15", [{ description: "Consulta general", serviceId: svc.c }]), await enc(uid("pat"), "2026-03-31", [{ description: "Consulta general", serviceId: svc.c }]));
    const abril = await enc(uid("pat"), "2026-04-01", [{ description: "Consulta general", serviceId: svc.c }]);
    for (const a of [...encs, abril]) await confirmAccept(a);
    assert.equal((await call(`/facturacion/encuentros/${encs[0]}/pagos`, d1, "POST", { payer: "ars", method: "transferencia", amount: "1,200.00", paidAt: "2026-04-20" })).status, 201);
    assert.equal((await call(`/facturacion/encuentros/${encs[3]}/pagos`, d1, "POST", { payer: "paciente", method: "efectivo", amount: "1,000.00", paidAt: "2026-03-15" })).status, 201);
    const fpart = (await db.factFiscalDoc.findFirst({ where: { encounterId: encs[4], kind: "factura" } }))!;
    const nc = await call(`/facturacion/comprobantes/${fpart.id}/nota-credito`, d1, "POST", { amount: "200.00", reason: "Descuento" });
    assert.equal(nc.status, 201, JSON.stringify(nc.body));
    for (const d of await db.factFiscalDoc.findMany({ where: { encounterId: encs[4], kind: "nota_credito" } })) await svcMod.processDoc(db, d.id, later(1));

    const q = "desde=2026-03-01&hasta=2026-03-31";
    const all = (await call(`/facturacion/dashboard?${q}`, d1)).body;
    const t = all.totales;
    assert.equal(all.encuentros, 5); assert.equal(all.pacientes, 5);
    assert.equal(t.ingresosBrutosCents, 650000);
    assert.equal(t.facturadoArsCents, 360000); assert.equal(t.copagosCents, 90000); assert.equal(t.particularesCents, 200000);
    assert.equal(t.cobradoArsCents, 120000); assert.equal(t.pendienteArsCents, 240000); assert.equal(t.cobradoPacientesCents, 100000);
    assert.equal(t.notasCreditoCents, 20000); assert.equal(t.netoCents, 120000 + 100000 - 20000);
    assert.deepEqual(all.cie10.map((x: any) => [x.code, x.n]), [["J06.9", 2], ["I10", 1]]);
    assert.deepEqual(all.porArs.map((r: any) => [r.arsId, r.encuentros, r.facturadoCents, r.cobradoCents]), [["humano", 3, 360000, 120000]]);
    // Conciliación con los comprobantes aceptados de la BD.
    const docs = await db.factFiscalDoc.findMany({ where: { encounterId: { in: encs }, status: { in: ["aceptado", "aceptado_condicional"] } } });
    const sumDocs = docs.reduce((a, d) => a + (d.kind === "nota_credito" ? -d.amountCents : d.amountCents), 0);
    assert.equal(t.comprobantesAceptadosCents, sumDocs);
    assert.equal(sumDocs, 650000 - 20000);
    const seg = (await call(`/facturacion/dashboard?${q}&vista=seguro`, d1)).body, par = (await call(`/facturacion/dashboard?${q}&vista=particular`, d1)).body;
    assert.equal(seg.encuentros, 3); assert.equal(par.encuentros, 2);
    assert.equal(seg.totales.ingresosBrutosCents + par.totales.ingresosBrutosCents, t.ingresosBrutosCents);
    assert.equal(seg.totales.comprobantesAceptadosCents + par.totales.comprobantesAceptadosCents, sumDocs);
    assert.equal((await call(`/facturacion/dashboard?desde=2026-03-31&hasta=2026-03-01`, d1)).status, 400);

    const x = await bin(`/facturacion/dashboard/excel?mes=2026-03`);
    assert.equal(x.status, 200); assert.match(String(x.type), /spreadsheetml/);
    const { readXlsx } = await import("../facturacion/xlsx");
    const sh = readXlsx(x.buf);
    assert.deepEqual(sh.map((s) => s.name), ["Resumen", "Detalle", "ARS", "Particulares", "CxC", "Glosas", "Notas de crédito"]);
    const res = sh[0].rows;
    assert.equal(Math.round(cell(res, "Comprobantes aceptados, neto (RD$)") * 100), t.comprobantesAceptadosCents);
    assert.equal(Math.round(cell(res, "Ingresos brutos (RD$)") * 100), t.ingresosBrutosCents);
    const det = sh[1].rows;
    assert.deepEqual(det[0].slice(0, 8), ["e-NCF", "Tipo e-CF", "Documento", "Destinatario", "RNC/Cédula comprador", "Fecha comprobante", "Monto (RD$)", "ITBIS (RD$)"]);
    const accRows = det.slice(1).filter((r) => r[8] === "aceptado" || r[8] === "aceptado_condicional");
    assert.equal(Math.round(accRows.reduce((a, r) => a + (r[2] === "nota_credito" ? -1 : 1) * Number(r[6]), 0) * 100), sumDocs);
    assert.equal(accRows.length, docs.length);
    assert.ok(det.slice(1).every((r) => /^E\d{12}$/.test(r[0])));
    assert.equal(sh[6].rows.length, 2); // 1 nota de crédito
    assert.equal(sh[3].rows.length, 3); // 2 particulares
    const segX = readXlsx((await bin(`/facturacion/dashboard/excel?mes=2026-03&vista=seguro`)).buf);
    assert.equal(Math.round(cell(segX[0].rows, "Comprobantes aceptados, neto (RD$)") * 100), seg.totales.comprobantesAceptadosCents);
    assert.equal((await bin(`/facturacion/dashboard/excel?mes=2026-13`)).status, 400);

    // Aislamiento: la otra entidad no ve nada.
    const other = (await call(`/facturacion/dashboard?${q}`, d2)).body;
    assert.equal(other.encuentros, 0); assert.equal(other.totales.ingresosBrutosCents, 0);
    const blob = JSON.stringify(audits.rows.filter((r) => r.action.startsWith("fact.reporte")).map((r) => [r.action, (r as any).object, r.after]));
    assert.ok(blob.includes("\"year\":2026,\"month\":3"), blob.slice(0, 300));
    assert.doesNotMatch(blob, /pat-|Consulta general|cedula|RD\$/i);
  });

  it("job del día 1: genera el Excel del mes anterior una sola vez; listado y descarga con aislamiento", async () => {
    const { monthlyReportTick } = await import("../facturacion/reports");
    const now = new Date("2026-04-01T05:00:00Z"); // 1 de abril 01:00 hora RD
    assert.equal(await monthlyReportTick(db, now, [entityId]), 1);
    assert.equal(await monthlyReportTick(db, new Date("2026-04-01T20:00:00Z"), [entityId]), 0); // idempotente
    const list = (await call(`/facturacion/reportes/mensuales`, d1)).body.reports;
    assert.deepEqual(list.map((r: any) => r.period), ["2026-03"]);
    const f = await bin(`/facturacion/reportes/mensuales/${list[0].id}/xlsx`);
    assert.equal(f.status, 200);
    const { readXlsx } = await import("../facturacion/xlsx");
    assert.equal(readXlsx(f.buf)[0].rows[0][1], "2026-03");
    assert.equal((await bin(`/facturacion/reportes/mensuales/${list[0].id}/xlsx`, d2)).status, 404);
    assert.deepEqual((await call(`/facturacion/reportes/mensuales`, d2)).body.reports, []);
  });
});
