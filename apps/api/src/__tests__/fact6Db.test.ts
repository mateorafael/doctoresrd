/** Fase 6 contra Postgres: reclamación individual y lote mensual por ARS (PDF+CSV), exclusiones con motivo, adjuntos por referencia, plantillas. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";

const DB_URL = process.env.TEST_DATABASE_URL;
const uid = (p: string) => `${p}-${randomBytes(6).toString("hex")}`;

describe("Facturación F6 (Postgres)", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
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
  /** Encuentro ARS confirmado; `accept` = procesa el e-CF a la ARS hasta aceptado. */
  const claimable = async (o: { date?: string; svc?: "c" | "e"; auth?: string; accept?: boolean; patient?: string } = {}) => {
    const pid = o.patient ?? uid("pat"); await pol(pid);
    const a = await enc(pid, o.date ?? "2026-03-10", [{ description: o.svc === "e" ? "Electrocardiograma" : "Consulta general", serviceId: svc[o.svc ?? "c"] }]);
    if (o.auth) await db.factEncounter.update({ where: { id: a }, data: { authorizationNumber: o.auth, authorizationStatus: "obtenida" } });
    assert.equal((await call(`/facturacion/encuentros/${a}/confirmar`, d1, "POST", {})).status, 200);
    if (o.accept !== false) for (const d of await db.factFiscalDoc.findMany({ where: { encounterId: a } })) assert.equal(await svcMod.processDoc(db, d.id, later(1)), "aceptado");
    return a;
  };
  const cubre = async (ids: string[]) => (await db.factCharge.aggregate({ where: { encounterId: { in: ids } }, _sum: { cubreArsCents: true } }))._sum.cubreArsCents ?? 0;
  const bin = async (path: string, bearer = d1) => { const r = await fetch(`${base}${path}`, { headers: { authorization: `Bearer ${bearer}` } }); return { status: r.status, type: r.headers.get("content-type"), buf: Buffer.from(await r.arrayBuffer()) }; };

  it("lote mensual de 5 con 1 excluido (falta autorización): totales cuadran en lote, PDF (índice + 4 reclamaciones) y CSV", async () => {
    const inc = [await claimable({ patient: uid("pat") }), await claimable({ date: "2026-03-02" }), await claimable({ svc: "e", auth: "AUT-77" }), await claimable({ date: "2026-03-31" })];
    const bad = await claimable({ svc: "e", date: "2026-03-15" }); // requiere autorización y no la tiene
    await claimable({ date: "2026-04-01" }); // otro mes: no entra
    const r = await call("/facturacion/reclamaciones/lotes", d1, "POST", { arsId: "humano", periodo: "2026-03" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.included, 4);
    const badNum = (await db.factEncounter.findUniqueOrThrow({ where: { id: bad } })).number;
    assert.deepEqual(r.body.excluded, [{ number: badNum, reason: "falta_autorizacion", motivo: "Falta número de autorización" }]);
    const total = await cubre(inc);
    assert.equal(r.body.batch.cubreArsCents, total);
    assert.equal(total, 120000 * 3 + 180000); // 3 consultas (1500 al 80%) + ECG (2000 al 100% − copago 200)
    const claims = await db.factClaim.findMany({ where: { batchId: r.body.batch.id } });
    assert.equal(claims.reduce((a, c) => a + c.cubreArsCents, 0), total);
    const pdf = await bin(`/facturacion/reclamaciones/lotes/${r.body.batch.id}/pdf`);
    assert.equal(pdf.status, 200); assert.equal(pdf.type, "application/pdf");
    assert.equal(pdf.buf.toString("latin1").match(/\/Type \/Page\b/g)?.length, 5); // índice + 4
    const csv = (await bin(`/facturacion/reclamaciones/lotes/${r.body.batch.id}/csv`)).buf.toString("utf8");
    const rows = csv.trim().split("\r\n");
    assert.equal(rows.length, 1 + 4 + 1 + 1);
    assert.match(rows[5]!, /^TOTAL,.*,4 reclamaciones,,6500\.00,5400\.00,1100\.00$/);
    assert.match(rows[6]!, new RegExp(`^${badNum},.*No incluido: Falta número de autorización`));
    assert.equal((await bin(`/facturacion/reclamaciones/lotes/${r.body.batch.id}/pdf`, d2)).status, 404); // aislamiento
    const list = (await call("/facturacion/reclamaciones/lotes", d1)).body.batches;
    assert.equal(list[0].included, 4);
    assert.deepEqual((await call("/facturacion/reclamaciones/lotes", d2)).body.batches, []);
    assert.equal((await call("/facturacion/reclamaciones/lotes", d1, "POST", { arsId: "humano", periodo: "2026-13" })).status, 400);
    assert.doesNotMatch(JSON.stringify(audits.rows), /Ana|paciente@example|001-/);
  });

  it("individual: monto ARS = suma cubre_ars; sin e-CF aceptado o sin autorización → 409 con motivo; adjuntos por referencia", async () => {
    const a = await claimable({ svc: "e", auth: "AUT-1" });
    const g = (await call(`/facturacion/encuentros/${a}/reclamacion`, d1)).body;
    assert.deepEqual([g.reclamable, g.cubreArsCents], [true, await cubre([a])]);
    assert.equal((await call(`/facturacion/encuentros/${a}/adjuntos`, d1, "POST", { kind: "foto", reference: "x" })).status, 400);
    const at = await call(`/facturacion/encuentros/${a}/adjuntos`, d1, "POST", { kind: "orden_medica", reference: "Orden #123 del expediente" });
    assert.equal(at.status, 201);
    assert.equal((await call(`/facturacion/encuentros/${a}/adjuntos`, d2, "POST", { kind: "receta", reference: "x" })).status, 404);
    const c = await call(`/facturacion/encuentros/${a}/reclamacion`, d1, "POST", {});
    assert.equal(c.status, 201);
    assert.equal(c.body.claim.cubreArsCents, 180000);
    const pdf = await bin(`/facturacion/reclamaciones/${c.body.claim.id}/pdf`);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.buf.subarray(0, 4).toString(), "%PDF");
    assert.equal((await bin(`/facturacion/reclamaciones/${c.body.claim.id}/pdf`, d2)).status, 404);
    assert.equal((await call(`/facturacion/encuentros/${a}/adjuntos/${at.body.attachment.id}`, d1, "DELETE")).status, 200);
    const noEcf = await claimable({ accept: false });
    assert.equal((await call(`/facturacion/encuentros/${noEcf}/reclamacion`, d1, "POST", {})).body.code, "SIN_ECF_ACEPTADO");
    const noAuth = await claimable({ svc: "e", date: "2026-05-05" });
    const r = await call(`/facturacion/encuentros/${noAuth}/reclamacion`, d1);
    assert.deepEqual([r.body.reclamable, r.body.motivo], [false, "Falta número de autorización"]);
    assert.equal((await call(`/facturacion/encuentros/${noAuth}/reclamacion`, d1, "POST", {})).body.code, "FALTA_AUTORIZACION");
  });

  it("plantilla por ARS (genérica por defecto), solo propietario", async () => {
    assert.equal((await call("/facturacion/reclamaciones/plantillas", d1)).body.defaultTitle, "Reclamación de servicios de salud");
    assert.equal((await call("/facturacion/reclamaciones/plantillas", d1, "PUT", { arsId: "humano", title: "Formulario de reclamación ARS Humano", footer: "Enviar a reclamaciones" })).status, 200);
    assert.equal((await call("/facturacion/reclamaciones/plantillas", d1, "PUT", { title: "Reclamación" })).status, 200);
    assert.deepEqual((await call("/facturacion/reclamaciones/plantillas", d1)).body.templates.map((t: any) => t.arsId), ["", "humano"]);
    assert.deepEqual((await call("/facturacion/reclamaciones/plantillas", d2)).body.templates, []);
  });
});
