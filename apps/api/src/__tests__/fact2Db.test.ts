/** Facturación fase 2 contra Postgres: importador asistido punta a punta, memoria por ARS, versionado, reversión, aislamiento. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";
import { writeXlsx } from "../facturacion/xlsx";

const DB_URL = process.env.TEST_DATABASE_URL;
const uid = (p: string) => `${p}-${randomBytes(6).toString("hex")}`;
const csv = (rows: string[][]) => Buffer.from(rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n")).toString("base64");

describe("Facturación F2 (Postgres)", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
  const db = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  let server: Server;
  let base = "";
  let audits: { rows: { action: string; after?: unknown; before?: unknown }[] };
  const D1 = uid("doc"), D2 = uid("doc"), ADM = uid("adm");
  let tok: (sub: string, role: string) => string;
  let d1 = "";
  const svc: Record<string, string> = {};

  const call = async (path: string, bearer: string, method = "GET", body?: unknown) => {
    const r = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", "x-drd-csrf": "1", authorization: `Bearer ${bearer}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  const ROWS20 = [
    ["Código", "Descripción", "Tarifa", "% Cobertura", "Copago"],
    ...Array.from({ length: 15 }, (_, i) => [`P${100 + i}`, `Texto ARS ${i}`, `${1000 + i * 10}.00`, "80", ""]),
    ["", "RADIOGRAFIA DE TORAX", "2,500.00", "80", ""],
    ["", "Electrocardiograma.", "1,800.00", "100", "200"],
    ["", "sonografia abdominal", "3,000.00", "70", ""],
    ["Z9", "Sonografía pélvica", "3,100.00", "70", ""],
    ["", "Resonancia magnética de rodilla", "9,000.00", "50", ""],
  ];

  before(async () => {
    process.env.BILLING_ENABLED = "1";
    process.env.FIELD_ENCRYPTION_KEY ??= "b".repeat(64);
    const { setFactDbForTests } = await import("../facturacion/db");
    setFactDbForTests(db);
    const { setAuditRepositoryForTests } = await import("../auxiliares/audit");
    audits = setAuditRepositoryForTests() as never;
    const { signToken } = await import("../middleware/auth");
    tok = (sub, role) => signToken({ sub, role: role as never, email: `${sub}@x.com` });
    const { createApp } = await import("../app");
    server = await new Promise((r) => { const s = createApp().listen(0, "127.0.0.1", () => r(s)); });
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    d1 = tok(D1, "doctor");
    assert.equal((await call("/facturacion/entidad/activar", d1, "POST", {})).status, 201);
    assert.equal((await call("/facturacion/entidad/activar", tok(D2, "doctor"), "POST", {})).status, 201);
    for (let i = 0; i < 15; i++) svc[`P${100 + i}`] = (await call("/facturacion/servicios", d1, "POST", { code: `P${100 + i}`, description: `Servicio ${i}`, kind: "procedimiento" })).body.service.id;
    for (const d of ["Radiografía de tórax", "Electrocardiograma", "Sonografía abdominal"]) svc[d] = (await call("/facturacion/servicios", d1, "POST", { description: d, particularPrice: "1,000.00" })).body.service.id;
  });
  after(async () => {
    server?.close();
    delete process.env.BILLING_ENABLED;
    await db.$disconnect();
  });

  it("catálogo: crear/editar solo dueño, precio particular en centavos, código único", async () => {
    const r = await call("/facturacion/servicios", d1);
    assert.equal(r.body.services.length, 18);
    const s = r.body.services.find((x: any) => x.description === "Electrocardiograma");
    assert.equal(s.particularPriceCents, 100000);
    assert.equal((await call("/facturacion/servicios", d1, "POST", { code: "P100", description: "dup" })).body.code, "DUPLICATE_CODE");
    assert.equal((await call(`/facturacion/servicios/${s.id}`, d1, "PATCH", { particularPrice: "1200.5" })).body.service.particularPriceCents, 120050);
    assert.equal((await call(`/facturacion/servicios/${s.id}`, tok(D2, "doctor"), "PATCH", { particularPrice: "1" })).status, 404);
  });

  it("(a) 20 filas → 18 aplicadas (15 código + 3 descripción), 2 en bandeja y NO en el tarifario; versión vigente por fecha", async () => {
    const up = await call("/facturacion/tarifarios/importar", d1, "POST", { arsId: "humano", plan: "", fileName: "tarifas.csv", fileBase64: csv(ROWS20) });
    assert.equal(up.status, 201);
    const a = up.body.analysis;
    assert.equal(a.headerRow, 1);
    assert.deepEqual([a.summary.total, a.summary.ok, a.summary.revisar, a.summary.error], [20, 18, 2, 0]);
    assert.equal(a.rows.find((r: any) => r.description === "Sonografía pélvica").suggestion.serviceId, svc["Sonografía abdominal"]);
    // nada se aplica hasta confirmar
    assert.equal(await db.factTariffVersion.count({ where: { importId: up.body.import.id } }), 0);
    const ap = await call(`/facturacion/tarifarios/importaciones/${up.body.import.id}/aplicar`, d1, "POST", { validFrom: "2026-01-01" });
    assert.equal(ap.status, 200);
    assert.equal(ap.body.applied, 18);
    const v = await call(`/facturacion/tarifarios/versiones/${ap.body.version.id}`, d1);
    assert.equal(v.body.version.items.length, 18);
    assert.ok(!v.body.version.items.some((i: any) => /pélvica|Resonancia/.test(i.service?.description ?? "")));
    const ekg = v.body.version.items.find((i: any) => i.serviceId === svc["Electrocardiograma"]);
    assert.deepEqual([ekg.priceCents, ekg.coverageBp, ekg.copayCents], [180000, 10000, 20000]);
    assert.equal((await call(`/facturacion/tarifarios/importaciones/${up.body.import.id}/aplicar`, d1, "POST", { validFrom: "2026-01-01" })).body.code, "IMPORT_CLOSED");
    const { versionAt } = await import("../facturacion/tariffs");
    const e = await db.factBillingEntity.findFirstOrThrow({ where: { ownerId: D1 } });
    assert.equal(await versionAt(db, e.id, "humano", "Plan X", new Date("2025-12-31T12:00:00Z")), null);
    assert.equal((await versionAt(db, e.id, "humano", "Plan X", new Date("2026-02-01T12:00:00Z")))?.id, ap.body.version.id);
  });

  it("(b) bandeja: emparejar/descartar se recuerda por ARS → el siguiente archivo se empareja solo; otra ARS no", async () => {
    const rows = [["Descripción", "Precio"], ["Sonografía pélvica", "3,200.00"], ["Resonancia magnética de rodilla", "9,000.00"], ["Texto ARS 0", "1,100.00"]];
    const i2 = await call("/facturacion/tarifarios/importar", d1, "POST", { arsId: "humano", fileName: "t2.csv", fileBase64: csv(rows) });
    assert.equal(i2.body.analysis.summary.revisar, 3); // sin código → "Texto ARS 0" no es exacto
    const id = i2.body.import.id;
    let r = await call(`/facturacion/tarifarios/importaciones/${id}/filas/2`, d1, "POST", { action: "emparejar", serviceId: svc["Sonografía abdominal"] });
    r = await call(`/facturacion/tarifarios/importaciones/${id}/filas/3`, d1, "POST", { action: "descartar" });
    r = await call(`/facturacion/tarifarios/importaciones/${id}/filas/4`, d1, "POST", { action: "crear", code: "N1", description: "Servicio nuevo" });
    assert.deepEqual([r.body.analysis.summary.ok, r.body.analysis.summary.descartadas, r.body.analysis.summary.revisar], [2, 1, 0]);
    assert.equal((await call(`/facturacion/tarifarios/importaciones/${id}/filas/2`, d1, "POST", { action: "emparejar", serviceId: "nope" })).status, 400);
    await call(`/facturacion/tarifarios/importaciones/${id}/descartar`, d1, "POST", {});
    // tercer archivo, misma ARS: se emparejan solas; vista previa sube/baja
    const i3 = await call("/facturacion/tarifarios/importar", d1, "POST", { arsId: "humano", fileName: "t3.csv", fileBase64: csv([["Código", "Descripción", "Precio"], ["", "Sonografía pélvica", "2,000.00"], ["", "Resonancia magnética de rodilla", "1"], ["P100", "x", "1,500.00"], ["P101", "x", "500.00"]]) });
    const a3 = i3.body.analysis;
    assert.deepEqual(a3.rows.map((x: any) => [x.status, x.matchedBy, x.change ?? null]), [["ok", "memoria", "baja"], ["descartada", "memoria", null], ["ok", "codigo", "sube"], ["ok", "codigo", "baja"]]);
    assert.deepEqual([a3.summary.sube, a3.summary.baja], [1, 2]);
    // otra ARS: la memoria no se comparte
    const o = await call("/facturacion/tarifarios/importar", d1, "POST", { arsId: "senasa", fileName: "o.csv", fileBase64: csv([["Descripción", "Precio"], ["Sonografía pélvica", "1"]]) });
    assert.equal(o.status, 201, JSON.stringify(o.body));
    assert.equal(o.body.analysis.rows[0].status, "revisar");
    // nueva versión + revertir importación completa
    const ap = await call(`/facturacion/tarifarios/importaciones/${i3.body.import.id}/aplicar`, d1, "POST", { validFrom: "2026-06-01" });
    assert.equal(ap.body.version.version, 2);
    const { versionAt } = await import("../facturacion/tariffs");
    const e = await db.factBillingEntity.findFirstOrThrow({ where: { ownerId: D1 } });
    assert.equal((await versionAt(db, e.id, "humano", null, new Date("2026-07-01T12:00:00Z")))?.version, 2);
    assert.equal((await versionAt(db, e.id, "humano", null, new Date("2026-03-01T12:00:00Z")))?.version, 1, "servicios de marzo usan la versión vigente entonces");
    assert.equal((await call(`/facturacion/tarifarios/versiones/${ap.body.version.id}/revertir`, d1, "POST", {})).status, 200);
    assert.equal((await versionAt(db, e.id, "humano", null, new Date("2026-07-01T12:00:00Z")))?.version, 1);
    assert.equal((await call(`/facturacion/tarifarios/versiones/${ap.body.version.id}/revertir`, d1, "POST", {})).status, 404);
  });

  it("(c) Excel con encabezados en la fila 7 → detectados; mapeo guardado por ARS; archivo original descargable", async () => {
    const x = writeXlsx([{ name: "Tarifario", rows: [["ARS EJEMPLO"], ["Tarifario 2026"], [], ["Fecha", "2026"], [], ["Notas"], ["Cód.", "Servicio", "Valor RD$"], ["P100", "Consulta", 1500], ["P101", "Otra", "333.33"], [], ["Total", "", 1833.33]] }]).toString("base64");
    const r = await call("/facturacion/tarifarios/importar", d1, "POST", { arsId: "humano", fileName: "t.xlsx", fileBase64: x });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const a = r.body.analysis;
    assert.equal(a.headerRow, 7);
    assert.deepEqual(a.rows.map((z: any) => [z.row, z.priceCents]), [[8, 150000], [9, 33333]]);
    const f = await fetch(`${base}/facturacion/tarifarios/importaciones/${r.body.import.id}/archivo`, { headers: { authorization: `Bearer ${d1}` } });
    assert.equal(Buffer.from(await f.arrayBuffer()).toString("base64"), x);
    // marcar encabezado/rango manualmente
    const m = await call(`/facturacion/tarifarios/importaciones/${r.body.import.id}`, d1, "PATCH", { headerRow: 7, endRow: 8, mapping: { codigo: 0, descripcion: 1, tarifa: 2 } });
    assert.equal(m.body.analysis.rows.length, 1);
    assert.equal((await call("/facturacion/tarifarios/importar", d1, "POST", { arsId: "humano", fileName: "x.pdf", fileBase64: "JVBERi0=" })).body.code, "UNSUPPORTED_FILE");
    assert.equal((await call("/facturacion/tarifarios/importar", d1, "POST", { arsId: "inventada", fileName: "x.csv", fileBase64: "YQ==" })).body.code, "UNKNOWN_ARS");
  });

  it("sinónimos editables por admin; aislamiento entre entidades; auditoría sin PII", async () => {
    assert.equal((await call("/facturacion-admin/sinonimos", d1, "POST", { field: "tarifa", synonym: "importe" })).status, 403);
    const s = await call("/facturacion-admin/sinonimos", tok(ADM, "admin"), "POST", { field: "tarifa", synonym: "Importe" });
    assert.equal(s.status, 201, JSON.stringify(s.body));
    const r = await call("/facturacion/tarifarios/importar", d1, "POST", { arsId: "humano", fileName: "i.csv", fileBase64: csv([["Código", "Importe"], ["P100", "10"]]) });
    assert.equal(r.body.analysis.headerRow, 1);
    await call(`/facturacion-admin/sinonimos/${s.body.synonym.id}`, tok(ADM, "admin"), "DELETE");
    const d2 = tok(D2, "doctor");
    assert.equal((await call(`/facturacion/tarifarios/importaciones/${r.body.import.id}`, d2)).status, 404);
    assert.equal((await call("/facturacion/tarifarios", d2)).body.versions.length, 0);
    assert.equal((await call("/facturacion/servicios", d2)).body.services.length, 0);
    const acts = audits.rows.map((x) => x.action);
    for (const a of ["fact.servicio.creado", "fact.tarifario.importacion_creada", "fact.tarifario.fila_resuelta", "fact.tarifario.aplicado", "fact.tarifario.revertido"]) assert.ok(acts.includes(a), a);
    const blob = JSON.stringify(audits.rows);
    assert.ok(!/tarifas\.csv|Sonograf|Resonancia/.test(blob), "auditoría solo con IDs/montos");
  });
});
