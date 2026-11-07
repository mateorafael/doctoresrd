/** Fase 5B contra Postgres: emisión automática vs manual, PDF solo aceptado, correo con reintentos/registro, adaptador DGII con configuración pendiente. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { PrismaClient } from "@prisma/client";

const DB_URL = process.env.TEST_DATABASE_URL;
const uid = (p: string) => `${p}-${randomBytes(6).toString("hex")}`;

describe("Facturación F5B (Postgres)", { skip: !DB_URL && "TEST_DATABASE_URL not set" }, () => {
  const db = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  let server: Server;
  let base = "";
  let audits: { rows: { action: string; after?: unknown; before?: unknown }[] };
  const D1 = uid("doc"), D2 = uid("doc");
  let d1 = "", d2 = "", entityId = "";
  const call = async (path: string, bearer: string, method = "GET", body?: unknown) => {
    const r = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", "x-drd-csrf": "1", authorization: `Bearer ${bearer}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: (await r.json().catch(() => null)) as any };
  };
  let n = 5000;
  const enc = async (patientId: string) =>
    (await db.factEncounter.create({
      data: { entityId, number: n++, patientId, professionalId: D1, serviceDate: new Date("2026-03-10T12:00:00-04:00"), type: "consulta", sourceKind: "test", sourceEntryId: uid("e"),
        lines: { create: [{ position: 0, kind: "consulta", description: "Consulta general", quantity: 1, serviceId: svc }] } },
    })).id;
  let svc = "";
  const mails: { body: any; headers: Record<string, string> }[] = [];
  let mailFail = 0;
  let mock: any, svcMod: any, prov: any, delivery: any;
  before(async () => {
    process.env.BILLING_ENABLED = "1";
    process.env.FIELD_ENCRYPTION_KEY ??= "b".repeat(64);
    process.env.RESEND_API_KEY = "re_test_dummy"; process.env.MAIL_FROM = "DoctoresRD <no-responder@doctoresrd.com>";
    const { setFactDbForTests } = await import("../facturacion/db");
    setFactDbForTests(db);
    const { setAuditRepositoryForTests } = await import("../auxiliares/audit");
    audits = setAuditRepositoryForTests() as never;
    const { setMailHttpClient } = await import("../services/mail");
    setMailHttpClient({ fetch: (async (_u: string, init: RequestInit) => {
      if (mailFail > 0) { mailFail--; return new Response("{}", { status: 500 }); }
      mails.push({ body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> });
      return new Response(JSON.stringify({ id: "re-" + mails.length }), { status: 200 });
    }) as never });
    const { signToken } = await import("../middleware/auth");
    const tok = (sub: string) => signToken({ sub, role: "doctor", email: `${sub}@x.com` });
    const { createApp } = await import("../app");
    server = await new Promise((r) => { const s = createApp().listen(0, "127.0.0.1", () => r(s)); });
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    d1 = tok(D1); d2 = tok(D2);
    entityId = (await call("/facturacion/entidad/activar", d1, "POST", {})).body.entity.id;
    await call("/facturacion/entidad/activar", d2, "POST", {});
    svc = (await call("/facturacion/servicios", d1, "POST", { code: "C1", description: "Consulta general", particularPrice: "1,000.00" })).body.service.id;
    assert.equal((await call("/facturacion/entidad/ajustes", d1, "PATCH", { ecfTipoPaciente: "32", ecfTipoNotaCredito: "34" })).status, 200);
    for (const t of ["32", "34"]) assert.equal((await call(`/facturacion/secuencias/${t}`, d1, "PUT", { desde: "1", hasta: "100000" })).status, 200);
    prov = await import("../facturacion/fiscal/provider");
    mock = new prov.MockFiscalProvider(); prov.setFiscalProviderForTests(mock);
    svcMod = await import("../facturacion/fiscal/service");
    delivery = await import("../facturacion/fiscal/delivery");
  });
  after(async () => {
    server?.close();
    prov?.setFiscalProviderForTests(null);
    const { resetMailHttpClient } = await import("../services/mail");
    resetMailHttpClient();
    delete process.env.BILLING_ENABLED; delete process.env.RESEND_API_KEY; delete process.env.MAIL_FROM;
    await db.$disconnect();
  });
  const later = (min: number) => new Date(Date.now() + min * 60_000);
  const confirmed = async (patientId: string) => {
    const a = await enc(patientId);
    assert.equal((await call(`/facturacion/encuentros/${a}/confirmar`, d1, "POST", {})).status, 200);
    return (await call(`/facturacion/comprobantes?encuentro=${a}`, d1)).body.docs[0];
  };
  const mailRows = (docId: string) => db.factFiscalMail.findMany({ where: { docId }, orderBy: { createdAt: "asc" } });
  const raw = async (path: string, bearer: string) => fetch(`${base}${path}`, { headers: { authorization: `Bearer ${bearer}` } });

  it("automático (defecto): confirmar → emitir → aceptado → correo con PDF+XML al paciente (idempotente); PDF solo si aceptado", async () => {
    const d = await confirmed("pat-1");
    assert.ok(d.releasedAt);
    assert.equal((await raw(`/facturacion/comprobantes/${d.id}/pdf`, d1)).status, 409); // aún no aceptado
    assert.equal(await svcMod.processDoc(db, d.id, later(1)), "aceptado");
    const pdf = await raw(`/facturacion/comprobantes/${d.id}/pdf`, d1);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get("content-type"), "application/pdf");
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), "%PDF");
    assert.equal((await raw(`/facturacion/comprobantes/${d.id}/pdf`, d2)).status, 404); // aislamiento
    const [m] = await mailRows(d.id);
    assert.equal(m.status, "pendiente");
    await svcMod.enqueueMail(db, d.id, "system"); // no duplica
    assert.equal((await mailRows(d.id)).length, 1);
    const before0 = mails.length;
    await delivery.sweepMails(db, later(2), 10_000);
    const mine = mails.slice(before0).filter((x) => x.headers["Idempotency-Key"] === `fact-mail-${m.id}`);
    assert.equal(mine.length, 1); // otros correos pendientes de la BD compartida no cuentan
    const sent = mine[0];
    assert.deepEqual(sent.body.to, ["paciente@example.com"]);
    const encf = (await db.factFiscalDoc.findUniqueOrThrow({ where: { id: d.id } })).encf;
    assert.deepEqual(sent.body.attachments.map((a: any) => a.filename), [`${encf}.pdf`, `${encf}.xml`]);
    assert.equal(sent.headers["Idempotency-Key"], `fact-mail-${m.id}`);
    assert.doesNotMatch(sent.body.text, /consulta general/i); // solo el comprobante, sin detalle clínico en el cuerpo
    const det = (await call(`/facturacion/comprobantes/${d.id}`, d1)).body;
    assert.deepEqual(det.mails.map((x: any) => x.status), ["enviado"]);
    await delivery.sweepMails(db, later(10), 10_000);
    assert.equal(mails.slice(before0).filter((x) => x.headers["Idempotency-Key"] === `fact-mail-${m.id}`).length, 1); // no reenvía
  });

  it("correo: falla temporal → reintento con backoff y misma Idempotency-Key; sin correo → queda descargable", async () => {
    const d = await confirmed("pat-1");
    assert.equal(await svcMod.processDoc(db, d.id, later(1)), "aceptado");
    mailFail = 1;
    assert.equal(await delivery.processMail(db, (await mailRows(d.id))[0].id, later(2)), "retry");
    let [m] = await mailRows(d.id);
    assert.deepEqual([m.status, m.attempts, m.lastError], ["pendiente", 1, "ENVIO_FALLIDO"]);
    assert.equal(await delivery.processMail(db, m.id, later(2)), "skip"); // backoff
    assert.equal(await delivery.processMail(db, m.id, later(5)), "enviado");
    [m] = await mailRows(d.id);
    assert.deepEqual([m.status, m.attempts], ["enviado", 2]);
    assert.equal(mails.at(-1)!.headers["Idempotency-Key"], `fact-mail-${m.id}`);

    const x = await confirmed(uid("pat")); // paciente sin correo
    assert.equal(await svcMod.processDoc(db, x.id, later(1)), "aceptado");
    assert.equal(await delivery.processMail(db, (await mailRows(x.id))[0].id, later(2)), "sin_correo");
    assert.equal((await raw(`/facturacion/comprobantes/${x.id}/pdf`, d1)).status, 200);
    assert.equal((await raw(`/facturacion/comprobantes/${x.id}/xml`, d1)).status, 200);
  });

  it("manual: emitirAutomatico=false → no se emite hasta \"Emitir\"; correo solo a pedido", async () => {
    assert.equal((await call("/facturacion/entidad/ajustes", d1, "PATCH", { emitirAutomatico: "si" })).status, 400);
    assert.equal((await call("/facturacion/entidad/ajustes", d1, "PATCH", { emitirAutomatico: false })).status, 200);
    try {
      const d = await confirmed("pat-1");
      assert.equal(d.releasedAt, null);
      await svcMod.sweepFiscal(db, later(5));
      assert.equal((await db.factFiscalDoc.findUniqueOrThrow({ where: { id: d.id } })).status, "pendiente_envio");
      assert.equal(await svcMod.processDoc(db, d.id, later(5)), "skip");
      const em = await call(`/facturacion/comprobantes/${d.id}/emitir`, d1, "POST", {});
      assert.equal(em.body.result, "aceptado");
      assert.equal((await mailRows(d.id)).length, 0); // no envía solo
      const before0 = mails.length;
      const s = await call(`/facturacion/comprobantes/${d.id}/enviar-correo`, d1, "POST", {});
      assert.equal(s.body.mail.status, "enviado");
      assert.equal(mails.length - before0, 1);
      assert.equal((await call(`/facturacion/comprobantes/${d.id}/emitir`, d1, "POST", {})).body.code, "YA_EMITIDO");
      const txt = JSON.stringify(audits.rows);
      assert.doesNotMatch(txt, /paciente@example\.com/);
    } finally {
      await call("/facturacion/entidad/ajustes", d1, "PATCH", { emitirAutomatico: true });
    }
  });

  it("adaptador DGII: opciones sin configurar → alerta (sin gastar intentos); configurado → RFCE aceptado con e-CF firmado", async () => {
    const forge = (await import("node-forge")).default;
    const keys = forge.pki.rsa.generateKeyPair(1024);
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey; cert.serialNumber = "01"; cert.validity.notBefore = new Date(Date.now() - 864e5); cert.validity.notAfter = new Date(Date.now() + 864e5);
    cert.setSubject([{ name: "commonName", value: "T" }]); cert.setIssuer([{ name: "commonName", value: "T" }]); cert.sign(keys.privateKey, forge.md.sha256.create());
    const { loadP12 } = await import("../facturacion/fiscal/dgii/sign");
    const KEY = loadP12(Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], "x", { algorithm: "3des" })).getBytes(), "binary"), "x");
    const { DgiiFiscalProvider } = await import("../facturacion/fiscal/dgii/client");
    const seen: string[] = [];
    const f = (async (url: string) => {
      seen.push(url);
      if (url.includes("validarsemilla")) return new Response(JSON.stringify({ token: "T" }), { status: 200 });
      if (url.includes("semilla")) return new Response(`<?xml version="1.0" encoding="utf-8"?><SemillaModel><valor>v</valor><fecha>2026-11-02T10:00:00</fecha></SemillaModel>`);
      if (url.includes("recepcionfc")) return new Response(JSON.stringify({ codigo: 1, estado: "Aceptado", mensajes: [] }), { status: 200 });
      throw new Error("unexpected");
    }) as never;
    prov.setFiscalProviderForTests(new DgiiFiscalProvider({ origin: "desktop", ambiente: "testecf", key: () => KEY, fetch: f }));
    try {
      const d = await confirmed(uid("pat"));
      assert.equal(await svcMod.processDoc(db, d.id, later(1)), "config");
      let row = await db.factFiscalDoc.findUniqueOrThrow({ where: { id: d.id } });
      assert.deepEqual([row.lastError, row.attempts], ["TIPO_INGRESOS_SIN_CONFIGURAR", 0]);
      assert.ok((await call("/facturacion/comprobantes/alertas", d1)).body.configuracionPendiente >= 1);
      assert.equal((await call("/facturacion/entidad/ajustes", d1, "PATCH", { ecfIndicadorFacturacion: "1" })).status, 400); // gravado no soportado
      assert.equal((await call("/facturacion/entidad/ajustes", d1, "PATCH", { ecfTipoIngresos: "01", ecfIndicadorFacturacion: "4" })).status, 200);
      assert.equal(await svcMod.processDoc(db, d.id, later(70)), "config");
      assert.equal((await db.factFiscalDoc.findUniqueOrThrow({ where: { id: d.id } })).lastError, "EMISOR_SIN_RNC");
      assert.equal((await call("/facturacion/entidad", d1, "PATCH", { rnc: "131123456", address: "Calle 1, Santo Domingo" })).status, 200);
      assert.equal(await svcMod.processDoc(db, d.id, later(140)), "aceptado");
      row = await db.factFiscalDoc.findUniqueOrThrow({ where: { id: d.id } });
      assert.match(row.signedXml!, /<ECF>[\s\S]*<TipoeCF>32<\/TipoeCF>[\s\S]*<SignatureValue>/);
      assert.match(row.qrUrl!, /^https:\/\/fc\.dgii\.gov\.do\/eCF\/ConsultaTimbreFC\?RncEmisor=131123456/);
      assert.equal(row.securityCode!.length, 6);
      assert.ok(seen.some((u) => u === "https://fc.dgii.gov.do/testecf/recepcionfc/api/recepcion/ecf"));
    } finally {
      prov.setFiscalProviderForTests(mock);
    }
  });
});
