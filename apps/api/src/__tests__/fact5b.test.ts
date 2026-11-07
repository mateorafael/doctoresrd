/** Fase 5B — adaptador DGII: XML validado contra XSD oficiales, firma XMLDSig, cliente HTTP (fetch simulado). */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import forge from "node-forge";
import { validateXML } from "xmllint-wasm";
import { buildEcf, buildRfce, DgiiDataError, fecha, fechaHora, type EcfOptions } from "../facturacion/fiscal/dgii/xml";
import { loadP12, signXml, verifyXml, securityCode } from "../facturacion/fiscal/dgii/sign";
import { DgiiFiscalProvider, mapCodigo, urls, ambienteFromEnv } from "../facturacion/fiscal/dgii/client";
import { ProviderTimeout, ProviderUnavailable, type EmitInput } from "../facturacion/fiscal/provider";

const XSD = join(__dirname, "../facturacion/fiscal/dgii/xsd");
/**
 * Los XSD oficiales se guardan sin modificar. Dos defectos impiden cargarlos en libxml2 y se corrigen solo aquí (sin cambiar semántica):
 *  - e-CF_31: name=" IndicadorServicioTodoIncluidoType" (espacio inicial).
 *  - RFCE_32: grupos no capturantes "(?:" (sintaxis .NET, no XSD) → "(".
 */
const compat = (x: string) => x.replace('name=" IndicadorServicioTodoIncluidoType"', 'name="IndicadorServicioTodoIncluidoType"').replace(/\(\?:/g, "(");
async function valid(xml: string, xsd: string) {
  const r = await validateXML({ xml: [{ fileName: "doc.xml", contents: xml }], schema: [{ fileName: xsd, contents: compat(readFileSync(join(XSD, xsd), "utf8")) }] });
  return { ok: r.valid, errors: r.errors.map((e) => e.message).join("\n") };
}
function testP12(pass = "prueba") {
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey; cert.serialNumber = "01";
  cert.validity.notBefore = new Date(Date.now() - 86_400_000); cert.validity.notAfter = new Date(Date.now() + 86_400_000 * 365);
  const attrs = [{ name: "commonName", value: "PRUEBA DoctoresRD" }];
  cert.setSubject(attrs); cert.setIssuer(attrs); cert.sign(keys.privateKey, forge.md.sha256.create());
  const der = forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], pass, { algorithm: "3des" })).getBytes();
  return Buffer.from(der, "binary");
}
const KEY = loadP12(testP12(), "prueba");
const opts: EcfOptions = { tipoIngresos: "01", tipoPago: "1", indicadorFacturacion: "4", indicadorBienoServicio: "2", fechaVencimientoSecuencia: new Date("2027-12-31T12:00:00Z") };
const issued = new Date("2026-11-02T15:30:00Z");
const base = (over: Partial<EmitInput> = {}): EmitInput => ({
  encf: "E320000000001", ecfType: "32", issuedAt: issued,
  issuer: { taxId: "131-12345-6", name: "Clínica Prueba & Asociados", address: "Av. Siempre Viva 1, Santo Domingo" },
  buyer: { taxId: "00112345678", name: "Paciente Prueba" },
  amountCents: 150000, itbisCents: 0, options: opts,
  lines: [{ description: "Consulta", quantity: 1, unitCents: 100000, amountCents: 100000 }, { description: "Electrocardiograma", quantity: 2, unitCents: 25000, amountCents: 50000 }],
  ...over,
});

describe("DGII XML (XSD oficiales v1.0)", () => {
  it("e-CF 32 firmado valida contra e-CF_32.xsd y la firma verifica", async () => {
    const s = signXml(buildEcf(base(), opts, issued), KEY);
    const v = await valid(s.xml, "e-CF_32.xsd");
    assert.ok(v.ok, v.errors);
    assert.ok(verifyXml(s.xml, KEY.certPem));
    assert.equal((await valid(s.xml.replace("<TipoIngresos>01", "<TipoIngresos>99"), "e-CF_32.xsd")).ok, false); // el validador sí rechaza
    assert.match(s.xml, /Reference URI=""/);
    assert.match(s.xml, /rsa-sha256/); assert.match(s.xml, /xmlenc#sha256/); assert.match(s.xml, /REC-xml-c14n-20010315/);
    assert.match(s.xml, /<X509Certificate>/);
    assert.match(s.xml, /<MontoTotal>1500.00<\/MontoTotal>/);
    assert.match(s.xml, /Clínica Prueba &amp; Asociados/);
    assert.equal(securityCode(s.signatureValue).length, 6);
    // alterar el XML invalida la firma
    assert.equal(verifyXml(s.xml.replace("1500.00</MontoTotal>", "1.00</MontoTotal>"), KEY.certPem), false);
  });
  it("e-CF 31 (crédito fiscal ARS) valida; exige RNC comprador y vencimiento de secuencia", async () => {
    const d = base({ encf: "E310000000007", ecfType: "31", buyer: { taxId: "101234567", name: "ARS Prueba" } });
    const v = await valid(signXml(buildEcf(d, { ...opts, tipoPago: "2" }, issued), KEY).xml, "e-CF_31.xsd");
    assert.ok(v.ok, v.errors);
    assert.throws(() => buildEcf({ ...d, buyer: { taxId: null, name: "X" } }, opts, issued), (e: DgiiDataError) => e.code === "COMPRADOR_SIN_RNC");
    assert.throws(() => buildEcf(d, { ...opts, fechaVencimientoSecuencia: null }, issued), (e: DgiiDataError) => e.code === "SECUENCIA_SIN_VENCIMIENTO");
  });
  it("e-CF 34 (nota de crédito) valida con InformacionReferencia; indicador >30 días", async () => {
    const ref = { encf: "E320000000001", issuedAt: new Date("2026-09-01T15:00:00Z"), reason: "Corrección", originalAmountCents: 150000 };
    const d = base({ encf: "E340000000002", ecfType: "34", amountCents: 50000, lines: [{ description: "Nota de crédito", quantity: 1, unitCents: 50000, amountCents: 50000 }], reference: ref });
    const xml = buildEcf(d, opts, issued);
    assert.ok((await valid(signXml(xml, KEY).xml, "e-CF_34.xsd")).ok);
    assert.match(xml, /<IndicadorNotaCredito>1<\/IndicadorNotaCredito>/);
    assert.match(xml, /<CodigoModificacion>3<\/CodigoModificacion>/);
    assert.match(buildEcf({ ...d, amountCents: 150000, lines: [{ description: "Nota", quantity: 1, unitCents: 150000, amountCents: 150000 }] }, opts, issued), /<CodigoModificacion>1<\/CodigoModificacion>/);
  });
  it("RFCE valida contra RFCE_32.xsd", async () => {
    const xml = signXml(buildRfce(base(), opts, "AbC123"), KEY).xml;
    const v = await valid(xml, "RFCE_32.xsd");
    assert.ok(v.ok, v.errors);
  });
  it("sin inventar: opciones y datos faltantes → error de configuración", () => {
    const c = (o: Partial<EcfOptions>, d: Partial<EmitInput> = {}) => { try { buildEcf(base(d), { ...opts, ...o }, issued); return "ok"; } catch (e) { return (e as DgiiDataError).code; } };
    assert.equal(c({ tipoIngresos: "" }), "TIPO_INGRESOS_SIN_CONFIGURAR");
    assert.equal(c({ indicadorFacturacion: "1" }), "INDICADOR_FACTURACION_SIN_CONFIGURAR");
    assert.equal(c({}, { issuer: { taxId: null, name: "X", address: "Y" } }), "EMISOR_SIN_RNC");
    assert.equal(c({}, { itbisCents: 100 }), "ITBIS_GRAVADO_NO_SOPORTADO");
    assert.equal(c({}, { amountCents: 1 }), "TOTALES_INCONSISTENTES");
    assert.equal(c({}, { ecfType: "41", encf: "E410000000001" }), "TIPO_ECF_NO_SOPORTADO");
  });
  it("fechas en hora RD (dd-MM-yyyy / dd-MM-yyyy HH:mm:ss)", () => {
    assert.equal(fecha(new Date("2026-11-01T02:00:00Z")), "31-10-2026");
    assert.equal(fechaHora(new Date("2026-11-02T15:30:05Z")), "02-11-2026 11:30:05");
  });
});

describe("DGII cliente (fetch simulado, sin red)", () => {
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  function fake(handlers: Record<string, (init?: RequestInit) => Response | Promise<Response>>) {
    const calls: { url: string; auth?: string }[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      calls.push({ url, auth: (init?.headers as Record<string, string> | undefined)?.Authorization });
      const k = Object.keys(handlers).find((h) => url.includes(h));
      if (!k) throw new Error("unexpected " + url);
      return handlers[k](init);
    }) as unknown as typeof fetch;
    return { f, calls };
  }
  const seed = `<?xml version="1.0" encoding="utf-8"?><SemillaModel><valor>abc</valor><fecha>2026-11-02T10:00:00</fecha></SemillaModel>`;
  const auth = { validarsemilla: async (i?: RequestInit) => { const x = await ((i!.body as FormData).get("xml") as Blob).text(); assert.ok(verifyXml(x, KEY.certPem)); return json({ token: "TKN", expira: new Date(Date.now() + 3600e3).toISOString() }); }, semilla: () => new Response(seed) };

  it("ambientes y URLs oficiales", () => {
    assert.equal(ambienteFromEnv("prod"), "ecf"); assert.equal(ambienteFromEnv("cert"), "certecf"); assert.equal(ambienteFromEnv(undefined), "testecf");
    assert.equal(urls("testecf").recepcion, "https://ecf.dgii.gov.do/testecf/recepcion/api/facturaselectronicas");
    assert.equal(urls("certecf").recepcionFc, "https://fc.dgii.gov.do/Certecf/recepcionfc/api/recepcion/ecf");
    assert.deepEqual([0, 1, 2, 3, 4].map((c) => mapCodigo(c)), ["enviado", "aceptado", "rechazado", "enviado", "aceptado_condicional"]);
  });
  it("e-CF 31: semilla→token→recepción (trackId) → consulta resultado aceptado; token reutilizado", async () => {
    const { f, calls } = fake({ ...auth, "trackids/consulta": () => json([]), facturaselectronicas: async (i) => { const b = (i!.body as FormData).get("xml") as File; assert.equal(b.name, "131123456E310000000007.xml"); return json({ trackId: "T-1" }); }, "consultas/estado": () => json({ trackId: "T-1", codigo: 1, estado: "Aceptado", mensajes: [] }) });
    const p = new DgiiFiscalProvider({ origin: "desktop", ambiente: "testecf", key: () => KEY, fetch: f });
    const d = base({ encf: "E310000000007", ecfType: "31", buyer: { taxId: "101234567", name: "ARS" }, options: { ...opts, tipoPago: "2" } });
    const r = await p.emit(d);
    assert.equal(r.status, "enviado"); assert.equal(r.trackId, "T-1"); assert.match(r.qrUrl!, /ConsultaTimbre\?RncEmisor=131123456&RncComprador=101234567&ENCF=E310000000007/);
    assert.equal(r.securityCode!.length, 6);
    assert.equal((await p.status("T-1")).status, "aceptado");
    assert.equal(calls.filter((c) => c.url.includes("semilla")).length, 2); // 1 semilla + 1 validar
    assert.ok(calls.filter((c) => c.url.includes("estado")).every((c) => c.auth === "Bearer TKN"));
  });
  it("idempotencia: trackId existente para el e-NCF → no reenvía", async () => {
    const { f, calls } = fake({ ...auth, "trackids/consulta": () => json([{ trackId: "T-OLD", estado: "En Proceso" }]), facturaselectronicas: () => json({ trackId: "T-NEW" }) });
    const r = await new DgiiFiscalProvider({ origin: "desktop", key: () => KEY, fetch: f }).emit(base({ encf: "E320000000009", amountCents: 30000000, lines: [{ description: "Cirugía", quantity: 1, unitCents: 30000000, amountCents: 30000000 }] }));
    assert.equal(r.trackId, "T-OLD");
    assert.equal(calls.filter((c) => c.url.includes("facturaselectronicas")).length, 0);
  });
  it("consumo < RD$250,000 → RFCE a fc.dgii (síncrono), e-CF completo se conserva; rechazo con mensajes", async () => {
    const { f } = fake({ ...auth, recepcionfc: () => json({ codigo: 2, estado: "Rechazado", mensajes: [{ codigo: "123", valor: "Error X" }], encf: "E320000000001", secuenciaUtilizada: false }) });
    const r = await new DgiiFiscalProvider({ origin: "desktop", key: () => KEY, fetch: f }).emit(base());
    assert.equal(r.status, "rechazado"); assert.equal(r.reason, "123 Error X");
    assert.match(r.signedXml!, /^<\?xml[\s\S]*<ECF>[\s\S]*<Signature/);
    assert.match(r.qrUrl!, /^https:\/\/fc\.dgii\.gov\.do\/eCF\/ConsultaTimbreFC\?RncEmisor=131123456&ENCF=E320000000001&MontoTotal=1500\.00&CodigoSeguridad=/);
  });
  it("errores de red: timeout → ProviderTimeout; 5xx → ProviderUnavailable; sin certificado → ProviderUnavailable", async () => {
    const slow = fake({ semilla: () => { const e = new Error("t"); e.name = "TimeoutError"; throw e; } });
    await assert.rejects(new DgiiFiscalProvider({ origin: "desktop", key: () => KEY, fetch: slow.f }).emit(base()), ProviderTimeout);
    const down = fake({ semilla: () => new Response("x", { status: 503 }) });
    await assert.rejects(new DgiiFiscalProvider({ origin: "desktop", key: () => KEY, fetch: down.f }).emit(base()), ProviderUnavailable);
    await assert.rejects(new DgiiFiscalProvider({ origin: "desktop", key: () => { throw new Error("no"); }, fetch: down.f }).emit(base()), ProviderUnavailable);
  });
});

describe("DGII replay and production gates", () => {
  it("a retry sends saved signed XML byte-for-byte without document signing", async () => {
    const saved = "<?xml version=\"1.0\"?>\n<ECF>  signed bytes\r\n</ECF>\n";
    const payloads: string[] = [];
    const p = new DgiiFiscalProvider({ origin: "desktop", ambiente: "testecf", fetch: (async (url, init) => {
      if (String(url).includes("trackids")) return new Response("[]");
      payloads.push(await ((init!.body as FormData).get("xml") as Blob).text());
      return new Response(JSON.stringify({ trackId: "retry-track" }));
    }) as typeof fetch });
    p.sign = () => { throw new Error("must never sign a retry"); };
    p.auth = async () => "test-token";
    const r = await p.emit(base({ ecfType: "31", encf: "E310000000001", signedPayload: { signedXml: saved, signedRfceXml: null, qrUrl: "saved-qr", securityCode: "ABC123" } }));
    assert.equal(r.trackId, "retry-track");
    assert.deepEqual(payloads, [saved]);
    assert.equal(r.signedXml, saved);
  });

  it("web origin and FREE_MODE cannot send even with accidental production configuration", async () => {
    const keys = ["FREE_MODE", "DGII_AMBIENTE", "DGII_PRODUCTION_ENABLED"];
    const old = keys.map((k) => process.env[k]);
    let calls = 0, signs = 0;
    const f = (async () => { calls++; throw new Error("network forbidden"); }) as typeof fetch;
    try {
      process.env.FREE_MODE = "0";
      process.env.DGII_AMBIENTE = "prod";
      process.env.DGII_PRODUCTION_ENABLED = "1";
      const web = new DgiiFiscalProvider({ fetch: f });
      web.sign = () => { signs++; throw new Error("forbidden"); };
      await assert.rejects(web.emit(base()), /DGII_SOLO_ESCRITORIO/);
      process.env.FREE_MODE = "1";
      const desktop = new DgiiFiscalProvider({ origin: "desktop", ambiente: "ecf", fetch: f });
      desktop.sign = web.sign;
      await assert.rejects(desktop.emit(base()), /DGII_FREE_MODE/);
      process.env.FREE_MODE = "0";
      delete process.env.DGII_PRODUCTION_ENABLED;
      await assert.rejects(desktop.emit(base()), /DGII_PRODUCCION_NO_AUTORIZADA/);
      assert.equal(calls, 0);
      assert.equal(signs, 0);
    } finally { keys.forEach((k, i) => old[i] === undefined ? delete process.env[k] : process.env[k] = old[i]); }
  });
});

it("signed payload persistence failure prevents authentication and transmission", async () => {
  let calls = 0;
  const p = new DgiiFiscalProvider({ origin: "desktop", key: () => KEY, fetch: (async () => { calls++; throw new Error("forbidden"); }) as typeof fetch });
  await assert.rejects(p.emit(base({ persistSigned: async () => { throw new Error("database unavailable"); } })), /database unavailable/);
  assert.equal(calls, 0);
});
