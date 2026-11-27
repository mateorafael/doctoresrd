/** DoctoresRD's own e-CFs: XML (XSD), HandyPay confirmation → one e-CF per payment, D1 store, PDF in KV, export endpoint, prod guard. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import forge from "node-forge";
import { validateXML } from "xmllint-wasm";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { MemoryAzulStore, setAzulStoreForTests } from "../azul/store";
import { MemoryHpEventStore, setHpEventStoreForTests } from "../handypay/events";
import { processEvent } from "../handypay/service";
import { doctors } from "../data/fake";
import { buildEcf, buildRfce } from "../facturacion/fiscal/dgii/xml";
import { DgiiFiscalProvider, platformProductionAllowed } from "../facturacion/fiscal/dgii/client";
import { loadP12, verifyXml } from "../facturacion/fiscal/dgii/sign";
import { ProviderUnavailable } from "../facturacion/fiscal/provider";
import { useLocalBindings } from "../platformEcf/localBindings";
import { emitInput, platformEnvironment, processOne, setPlatformProviderForTests } from "../platformEcf/service";
import { listRange, type EcfRow } from "../platformEcf/store";
import type { EcfBindings } from "../platformEcf/bindings";

const XSD = join(__dirname, "../facturacion/fiscal/dgii/xsd");
const compat = (x: string) => x.replace('name=" IndicadorServicioTodoIncluidoType"', 'name="IndicadorServicioTodoIncluidoType"').replace(/\(\?:/g, "(");
async function valid(xml: string, xsd: string) {
  const r = await validateXML({ xml: [{ fileName: "doc.xml", contents: xml }], schema: [{ fileName: xsd, contents: compat(readFileSync(join(XSD, xsd), "utf8")) }] });
  return { ok: r.valid, errors: r.errors.map((e) => e.message).join("\n") };
}
function testKey() {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey; cert.serialNumber = "01";
  cert.validity.notBefore = new Date(Date.now() - 86_400_000); cert.validity.notAfter = new Date(Date.now() + 86_400_000 * 365);
  cert.setSubject([{ name: "commonName", value: "PRUEBA" }]); cert.setIssuer([{ name: "commonName", value: "PRUEBA" }]); cert.sign(keys.privateKey, forge.md.sha256.create());
  return loadP12(Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], "x", { algorithm: "3des" })).getBytes(), "binary"), "x");
}
const KEY = testKey();
const TOKEN = "t".repeat(48);
const ENV: Record<string, string | undefined> = { FREE_MODE: "1", DEMO_MODE: undefined, ECF_EXPORT_TOKEN: TOKEN, PLATFORM_ECF_AMBIENTE: undefined, HANDYPAY_API_KEY: undefined, USD_DOP_RATE: "60" };
const saved: Record<string, string | undefined> = {};

/** Fake DGII TesteCF: semilla → token, RFCE (fc) → aceptado, recepción → trackId, estado → aceptado. */
const sent: { url: string; body: string }[] = [];
const fakeFetch = (async (url: string, init?: RequestInit) => {
  const u = String(url);
  const body = init?.body instanceof FormData ? await (init.body.get("xml") as Blob).text() : "";
  sent.push({ url: u, body });
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  if (u.endsWith("/semilla")) return new Response(`<?xml version="1.0" encoding="utf-8"?>\n<SemillaModel>\n  <valor>abc</valor>\n  <fecha>2026-11-27</fecha>\n</SemillaModel>`);
  if (u.endsWith("/validarsemilla")) return json({ token: "tok", expira: new Date(Date.now() + 3_600_000).toISOString() });
  if (u.includes("fc.dgii.gov.do")) return json({ codigo: 1, estado: "Aceptado", mensajes: [] });
  if (u.includes("/consultatrackids/")) return json([]);
  if (u.includes("/recepcion/api/facturaselectronicas")) return json({ trackId: "TRK-31-1" });
  if (u.includes("/consultaresultado/")) return json({ codigo: 1, estado: "Aceptado", mensajes: [] });
  return json({}, 404);
}) as typeof fetch;

let server: Server, base = "", b: EcfBindings, store: MemoryAzulStore;
const doctor = () => doctors[0];
const event = (id: string, sid: string, subId: string, ownerId: string) => ({
  id, type: "checkout.session.completed", created: Math.floor(Date.now() / 1000),
  data: { object: { id: sid, object: "checkout.session", payment_status: "paid", amount_total: 6000, currency: "usd", subscription: `sub_${sid}`, metadata: { drdSubscriptionId: subId, ownerType: "doctor", ownerId, line: "plan" } } },
});

before(async () => {
  for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  store = new MemoryAzulStore(); setAzulStoreForTests(store); setHpEventStoreForTests(new MemoryHpEventStore());
  b = await useLocalBindings();
  setPlatformProviderForTests((env) => new DgiiFiscalProvider({ origin: "platform", ambiente: env as "testecf", key: () => KEY, fetch: fakeFetch }));
  server = createApp().listen(0);
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => {
  server?.close();
  setPlatformProviderForTests(null);
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

async function newSub(ownerId: string) {
  return store.upsertSub("doctor", ownerId, {
    id: `sub-${ownerId}`, ownerType: "doctor", ownerId, interval: "monthly", status: "pending", cancelAtPeriodEnd: false, currentPeriodStart: null, currentPeriodEnd: null,
    dataVaultToken: null, cardLast4: null, cardBrand: null, tokenExpiry: null, failedAttempts: 0, pastDueSince: null, nextRetryAt: null, billingEmail: "doc@example.com", buyerTaxId: null,
    provider: "handypay", hpPlanSubId: null, hpSeatsSubId: null, hpPlanStatus: null, hpSeatsStatus: null, hpSeatQty: 0, hpCustomerId: null,
  }, {});
}
const all = () => listRange(b.db, { limit: 100, offset: 0 });
/** Background sends run as plain promises in Node: wait for them, then drive anything still open. */
const settle = async () => {
  for (let i = 0; i < 50; i++) {
    const open = (await all()).filter((r) => !["aceptado", "rechazado"].includes(r.status));
    if (!open.length) return;
    for (const r of open) await processOne(r.id, b, Date.now() + 10 * 60_000);
    await new Promise((res) => setTimeout(res, 20));
  }
};

describe("platform e-CF", () => {
  it("HandyPay confirmation → E32 (taxed, USD) accepted via RFCE; duplicate webhooks create nothing", async () => {
    const d = doctor();
    const sub = await newSub(d.id);
    const r1 = await processEvent(event("evt_1", "cs_a1", sub.id, d.id));
    assert.equal(r1.status, 200);
    assert.equal((await processEvent(event("evt_1", "cs_a1", sub.id, d.id))).body.duplicate, true); // same event id
    const r3 = await processEvent(event("evt_2", "cs_a1", sub.id, d.id)); // other event id, same session/payment
    assert.equal(r3.status, 200);
    await settle();
    const rows = await all();
    assert.equal(rows.length, 1);
    const e = rows[0];
    assert.equal(e.ecf_type, "32");
    assert.equal(e.encf, "E320000000001");
    assert.equal(e.environment, "testecf");
    assert.equal(e.orig_total_cents, 6000);
    assert.equal(e.orig_net_cents + e.orig_itbis_cents, 6000);
    assert.equal(e.net_cents, Math.round(e.orig_net_cents * 60));
    assert.equal(e.itbis_cents, Math.round(e.net_cents * 0.18));
    assert.equal(e.status, "aceptado");
    assert.ok(e.signed_xml && verifyXml(e.signed_xml, KEY.certPem));
    assert.ok(e.signed_rfce_xml);
    assert.ok(e.pdf_key);
    assert.match(e.qr_url ?? "", /fc\.dgii\.gov\.do/);
    assert.ok(sent.some((s) => s.url.includes("fc.dgii.gov.do/testecf/")));
    assert.ok(!sent.some((s) => /ecf\.dgii\.gov\.do\/ecf\//.test(s.url)), "never production");
  });

  it("doctor with an RNC → E31 sent to TesteCF recepción with trackId; doctor tab lists it; PDF/XML download", async () => {
    const d = doctors[1];
    const sub = await newSub(d.id);
    await store.updateSub(sub.id, { buyerTaxId: "131234567" });
    await processEvent(event("evt_3", "cs_b1", sub.id, d.id));
    await settle();
    const e = (await all()).find((x) => x.owner_id === d.id)!;
    assert.equal(e.ecf_type, "31");
    assert.equal(e.encf, "E310000000001");
    assert.equal(e.track_id, "TRK-31-1");
    assert.equal(e.status, "aceptado");
    const tok = signToken({ sub: d.id, email: d.email ?? "x@y.z", role: "doctor" } as never);
    const h = { Authorization: `Bearer ${tok}`, "X-DRD-CSRF": "1" };
    const list = (await (await fetch(`${base}/doctors/me/ecf`, { headers: h })).json()) as { receipts: { id: string; testCopy: boolean; encf: string }[] };
    assert.equal(list.receipts.length, 1);
    assert.equal(list.receipts[0].testCopy, true);
    const pdf = await fetch(`${base}/doctors/me/ecf/${e.id}/pdf`, { headers: h });
    assert.equal(pdf.status, 200);
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), "%PDF");
    const xml = await (await fetch(`${base}/doctors/me/ecf/${e.id}/xml`, { headers: h })).text();
    assert.match(xml, /<eNCF>E310000000001<\/eNCF>/);
    // another doctor cannot read it
    const other = signToken({ sub: doctors[0].id, email: "o@y.z", role: "doctor" } as never);
    assert.equal((await fetch(`${base}/doctors/me/ecf/${e.id}/pdf`, { headers: { Authorization: `Bearer ${other}` } })).status, 404);
  });

  it("signed XML validates against the official XSD (E31, E32, RFCE)", async () => {
    for (const e of await all()) {
      const unsigned = e.signed_xml ?? "";
      const r = await valid(unsigned, `e-CF_${e.ecf_type}.xsd`);
      assert.ok(r.ok, r.errors);
      if (e.signed_rfce_xml) {
        const rr = await valid(e.signed_rfce_xml, "RFCE_32.xsd");
        assert.ok(rr.ok, rr.errors);
      }
      assert.match(unsigned, /<IndicadorFacturacion>1<\/IndicadorFacturacion>/);
      assert.match(unsigned, /<TipoMoneda>USD<\/TipoMoneda>/);
      assert.match(unsigned, /<RNCEmisor>40226274773<\/RNCEmisor><RazonSocialEmisor>Rafael Mateo<\/RazonSocialEmisor>/);
    }
    // builder also directly
    const e = (await all())[0] as EcfRow;
    const doc = emitInput(e);
    assert.match(buildEcf({ ...doc, signedPayload: undefined }, doc.options!, new Date()), /<MontoGravadoTotal>/);
    assert.match(buildRfce(doc, doc.options!, "abc123"), /<TotalITBIS1>/);
  });

  it("export endpoint: token required, date filter, XML/PDF download", async () => {
    assert.equal((await fetch(`${base}/ecf-export/v1/docs`)).status, 404);
    assert.equal((await fetch(`${base}/ecf-export/v1/docs`, { headers: { Authorization: "Bearer nope" } })).status, 404);
    const h = { Authorization: `Bearer ${TOKEN}` };
    const today = new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 10);
    const j = (await (await fetch(`${base}/ecf-export/v1/docs?from=${today}&to=${today}`, { headers: h })).json()) as { count: number; docs: { xmlUrl: string; pdfUrl: string; testCopy: boolean }[] };
    assert.equal(j.count, 2);
    assert.ok(j.docs.every((d) => d.testCopy));
    const none = (await (await fetch(`${base}/ecf-export/v1/docs?from=2020-01-01&to=2020-01-31`, { headers: h })).json()) as { count: number };
    assert.equal(none.count, 0);
    const x = await fetch(j.docs[0].xmlUrl.replace(/^https?:\/\/[^/]+/, base), { headers: h });
    assert.equal(x.status, 200);
    const p = await fetch(j.docs[0].pdfUrl.replace(/^https?:\/\/[^/]+/, base), { headers: h });
    assert.equal(Buffer.from(await p.arrayBuffer()).subarray(0, 4).toString(), "%PDF");
  });

  it("production DGII is unreachable without every explicit flag", async () => {
    process.env.PLATFORM_ECF_AMBIENTE = "prod";
    assert.equal(platformEnvironment(), "testecf");
    assert.equal(platformProductionAllowed(), false);
    const p = new DgiiFiscalProvider({ origin: "platform", ambiente: "ecf", key: () => KEY, fetch: fakeFetch });
    await assert.rejects(() => p.auth(), (e: unknown) => e instanceof ProviderUnavailable && (e as Error).message === "DGII_PRODUCCION_NO_AUTORIZADA");
    delete process.env.PLATFORM_ECF_AMBIENTE;
    // the shared adapter is still closed to the web API for doctors' own invoices
    await assert.rejects(() => new DgiiFiscalProvider({ ambiente: "testecf", key: () => KEY, fetch: fakeFetch }).auth(), /DGII_SOLO_ESCRITORIO/);
  });
});
