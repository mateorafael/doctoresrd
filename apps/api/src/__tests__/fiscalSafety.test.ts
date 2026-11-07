import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { getPatient } from "../data/accountStore";
import { processDoc } from "../facturacion/fiscal/service";
import { DgiiFiscalProvider } from "../facturacion/fiscal/dgii/client";
import { ProviderTimeout, setFiscalProviderForTests, type FiscalProvider } from "../facturacion/fiscal/provider";

const copy = <T>(v: T): T => structuredClone(v);
function matches(row: any, where: any): boolean {
  return Object.entries(where).every(([k, v]: [string, any]) => {
    if (k === "OR") return v.some((w: any) => matches(row, w));
    const value = row[k];
    if (v && typeof v === "object" && !(v instanceof Date)) return Object.entries(v).every(([op, arg]: [string, any]) => {
      if (op === "in") return arg.includes(value);
      if (op === "not") return value !== arg;
      if (op === "lte") return value <= arg;
      if (op === "lt") return value < arg;
      if (op === "gt") return value > arg;
      throw new Error("unsupported predicate " + op);
    });
    return value === v;
  });
}
function fixture(over: Record<string, unknown> = {}) {
  let row: any = { id: "doc1", entityId: "entity", encounterId: "encounter", kind: "factura", recipient: "ars", status: "pendiente_envio", ecfType: "31", encf: "E310000000001", issuedAt: new Date(), releasedAt: new Date(), nextAttemptAt: new Date(0), lockedUntil: null, leaseToken: null, signedXml: null, signedRfceXml: null, qrUrl: null, securityCode: null, trackId: null, attempts: 0, amountCents: 10000, itbisCents: 0, buyerTaxId: "101234567", buyerName: "ARS", ...over };
  const events: any[] = [];
  let sequence = 1;
  let failNumberWrite = false;
  const db: any = {
    factFiscalDoc: {
      findUniqueOrThrow: async () => copy(row),
      updateMany: async ({ where, data }: any) => {
        if (!matches(row, where)) return { count: 0 };
        Object.assign(row, data); return { count: 1 };
      },
      update: async ({ data }: any) => {
        if (failNumberWrite && data.encf) throw new Error("crash assigning number");
        Object.assign(row, data); return copy(row);
      },
    },
    factFiscalEvent: { create: async ({ data }: any) => { events.push(data); } },
    factBillingEntity: { findUnique: async () => ({ settings: {} }), findUniqueOrThrow: async () => ({ name: "Test", rnc: "131123456", address: "Test", settings: { ecfTipoIngresos: "01", ecfIndicadorFacturacion: "4" } }) },
    factEncounter: { findUniqueOrThrow: async () => ({ patientId: "patient", arsId: "humano" }) },
    factCharge: { findMany: async () => [{ description: "Consulta", quantity: 1, cubreArsCents: 10000, pacientePagaCents: 0 }] },
    factEcfSequence: { findUnique: async () => ({ expiresAt: new Date("2028-01-01") }) },
    $queryRaw: async () => [{ n: BigInt(sequence++) }],
    $transaction: async (fn: (tx: any) => unknown) => {
      const before = copy(row), seq = sequence, length = events.length;
      try { return await fn(db); }
      catch (e) { row = before; sequence = seq; events.length = length; throw e; }
    },
  };
  return { db, row: () => copy(row), events, sequence: () => sequence, failNumber: () => { failNumberWrite = true; } };
}
afterEach(() => setFiscalProviderForTests(null));

it("an expired worker cannot overwrite a newer worker's result or append its event", async () => {
  const f = fixture();
  let release!: () => void, entered!: () => void;
  const hold = new Promise<void>((r) => { release = r; });
  const started = new Promise<void>((r) => { entered = r; });
  let calls = 0;
  const p: FiscalProvider = {
    name: "test",
    emit: async () => { if (++calls === 1) { entered(); await hold; return { status: "rechazado", reason: "old worker" }; } return { status: "aceptado", trackId: "new worker" }; },
    creditNote: async () => { throw new Error("unexpected"); }, status: async () => { throw new Error("unexpected"); },
  };
  setFiscalProviderForTests(p);
  const first = processDoc(f.db, "doc1");
  await started;
  assert.equal(await processDoc(f.db, "doc1", new Date(Date.now() + 121000)), "aceptado");
  release();
  assert.equal(await first, "skip");
  assert.equal(f.row().status, "aceptado");
  assert.equal(f.row().trackId, "new worker");
  assert.equal(f.row().leaseToken, null);
  assert.deepEqual(f.events.map((e) => e.to), ["aceptado"]);
});

it("a timeout keeps the exact signed XML and retry never signs the document again", async () => {
  const f = fixture();
  let signs = 0, transmissions = 0;
  const xml = "<ECF>signed once\r\n</ECF>\n";
  const p = new DgiiFiscalProvider({ origin: "desktop", ambiente: "testecf", fetch: (async (url, init) => {
    if (String(url).includes("trackids")) return new Response("[]");
    assert.equal(f.row().signedXml, xml, "must persist before network transmission");
    assert.equal(await ((init!.body as FormData).get("xml") as Blob).text(), xml);
    if (++transmissions === 1) { const e = new Error("timeout"); e.name = "TimeoutError"; throw e; }
    return new Response(JSON.stringify({ trackId: "T1" }));
  }) as typeof fetch });
  p.auth = async () => "test-token";
  p.sign = () => { signs++; return { xml, securityCode: "ABC123", firma: new Date(), rfce: false, rfceXml: null }; };
  setFiscalProviderForTests(p);
  assert.equal(await processDoc(f.db, "doc1"), "retry");
  assert.equal(f.row().signedXml, xml);
  assert.equal(await processDoc(f.db, "doc1", new Date(Date.now() + 61000)), "enviado");
  assert.equal(signs, 1);
  assert.equal(transmissions, 2);
});

it("RFCE without a track is never re-emitted after an uncertain transmission", async () => {
  const f = fixture({ ecfType: "32", encf: "E320000000001" });
  let transmissions = 0;
  const p = new DgiiFiscalProvider({ origin: "desktop", fetch: (async () => { transmissions++; throw new ProviderTimeout(); }) as typeof fetch });
  p.auth = async () => "test-token";
  p.sign = () => ({ xml: "signed ECF", securityCode: "ABC123", firma: new Date(), rfce: true, rfceXml: "signed RFCE" });
  setFiscalProviderForTests(p);
  assert.equal(await processDoc(f.db, "doc1"), "retry");
  assert.equal(f.row().status, "enviado");
  assert.equal(f.row().signedRfceXml, "signed RFCE");
  assert.equal(await processDoc(f.db, "doc1", new Date(Date.now() + 61000)), "reconcile");
  assert.equal(transmissions, 1);
});

it("failure attaching an allocated e-NCF rolls back the sequence increment", async () => {
  const f = fixture({ encf: null, issuedAt: null });
  f.failNumber();
  assert.equal(await processDoc(f.db, "doc1"), "retry");
  assert.equal(f.row().encf, null);
  assert.equal(f.sequence(), 1);
});

it("a worker cannot complete even its own token after the lease expires", async () => {
  const f = fixture();
  const p: FiscalProvider = {
    name: "test", emit: async () => { await f.db.factFiscalDoc.update({ data: { lockedUntil: new Date(0) } }); return { status: "aceptado" }; },
    creditNote: async () => { throw new Error("unexpected"); }, status: async () => { throw new Error("unexpected"); },
  };
  setFiscalProviderForTests(p);
  assert.equal(await processDoc(f.db, "doc1"), "skip");
  assert.equal(f.row().status, "pendiente_envio");
  assert.deepEqual(f.events, []);
});


it("issuance snapshots the patient email once, including across retries", async () => {
  const patient = getPatient("pat-1")!;
  const original = patient.email;
  const f = fixture({ recipient: "paciente", encf: null, issuedAt: null, buyerEmail: null });
  f.db.factEncounter.findUniqueOrThrow = async () => ({ patientId: patient.id });
  setFiscalProviderForTests({ name: "test", emit: async () => { throw new ProviderTimeout(); }, creditNote: async () => { throw new Error("unexpected"); }, status: async () => { throw new Error("unexpected"); } });
  try {
    patient.email = "issuance@example.com";
    assert.equal(await processDoc(f.db, "doc1"), "retry");
    assert.equal(f.row().buyerEmail, "issuance@example.com");
    patient.email = "changed@example.com";
    assert.equal(await processDoc(f.db, "doc1", new Date(Date.now() + 61000)), "retry");
    assert.equal(f.row().buyerEmail, "issuance@example.com");
  } finally { patient.email = original; }
});
