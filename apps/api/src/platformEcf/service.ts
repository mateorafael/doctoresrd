/**
 * DoctoresRD's OWN e-CFs for subscription payments (emisor: the operator, RNC 40226274773).
 *
 * Flow: HandyPay confirms a payment (handypay/service.ts settlePaid) → enqueue() inserts one row per
 * payment in D1 with its e-NCF (idempotent: payment_id UNIQUE) → process() signs once (the signed XML is
 * stored before any network I/O; retries resend those exact bytes), sends it to the DGII TEST environment
 * (RFCE for E32 under the threshold, full e-CF otherwise), polls the result, and stores the printed
 * representation (PDF) in Workers KV. Reuses the DGII adapter (facturacion/fiscal/dgii).
 *
 * Environment: testecf by default; PLATFORM_ECF_AMBIENTE=cert → certecf. Production DGII needs
 * PLATFORM_ECF_AMBIENTE=prod AND platformProductionAllowed() (DGII_PRODUCTION_ENABLED=1, DGII_AMBIENTE=prod,
 * PLATFORM_ECF_PRODUCTION=1, FREE_MODE off) — enforced again inside the adapter.
 * Demo (DEMO_MODE) never talks to DGII: documents are produced by the mock provider and labeled as a simulation.
 * Only issuing: DoctoresRD exposes no e-CF reception / commercial-approval endpoints.
 */
import { randomUUID } from "node:crypto";
import { LEGAL_OPERATOR_ADDRESS } from "@doctoresrd/shared";
import { isDemoMode } from "../config/demoMode";
import { moduleLogger } from "../observability/logger";
import { getPricingConfig } from "../services/pricingConfig";
import { getDoctor } from "../data/fake";
import { azulStore, type Pay, type Sub } from "../azul/store";
import { lookupTaxId } from "../dgii/padron";
import { parseTaxId } from "../dgii/taxId";
import { DgiiFiscalProvider, platformProductionAllowed, type DgiiAmbiente } from "../facturacion/fiscal/dgii/client";
import { DgiiDataError, type EcfOptions } from "../facturacion/fiscal/dgii/xml";
import { MockFiscalProvider, ProviderTimeout, ProviderUnavailable, type EmitInput, type EmitResult, type FiscalProvider } from "../facturacion/fiscal/provider";
import { ecfBindings, runInBackground, type EcfBindings } from "./bindings";
import { byId, dueIds, nextDueAt, insertWithEncf, patch, takeLease, type EcfRow } from "./store";
import { renderEcfPdf } from "./pdf";

const log = moduleLogger("platform-ecf");

const EMISOR = { rnc: "40226274773", name: "Rafael Mateo", address: LEGAL_OPERATOR_ADDRESS, commercial: "DoctoresRD.com" } as const;
const FINAL = ["aceptado", "aceptado_condicional", "rechazado"];
const BACKOFF_MIN = [1, 5, 15, 60, 240, 360];
const LEASE_MS = 120_000;

type PlatformEnv = DgiiAmbiente | "demo";
/** Where this API's own e-CFs go. Never production unless every production flag is set. */
export function platformEnvironment(env: NodeJS.ProcessEnv = process.env): PlatformEnv {
  if (isDemoMode(env)) return "demo";
  const v = (env.PLATFORM_ECF_AMBIENTE ?? "").trim().toLowerCase();
  if (v === "prod" && platformProductionAllowed(env)) return "ecf";
  return v === "cert" ? "certecf" : "testecf";
}
/** Anything outside the "ecf" environment is a test copy. */
const isTestCopy = (environment: string) => environment !== "ecf";

/** DGII options for a subscription sale: income from operations, paid (contado), card, taxed ITBIS 18%, service. */
function options(row: Pick<EcfRow, "ecf_type" | "rate" | "orig_net_cents" | "orig_itbis_cents" | "orig_total_cents">): EcfOptions {
  return {
    tipoIngresos: "01", tipoPago: "1", indicadorFacturacion: "1", indicadorBienoServicio: "2", allowGravado: true, formaPago: "3",
    // Test/cert sequences: DGII validates the authorized range only in production; the expiry is required on E31.
    fechaVencimientoSecuencia: row.ecf_type === "31" ? new Date(process.env.PLATFORM_ECF_SEQ_EXPIRES ?? "2028-12-31T12:00:00Z") : null,
    otraMoneda: { tipo: "USD", tipoCambio: row.rate, netCents: row.orig_net_cents, itbisCents: row.orig_itbis_cents, totalCents: row.orig_total_cents, lineNetCents: [row.orig_net_cents] },
  };
}

/** Provider input from a stored receipt row. */
export function emitInput(row: EcfRow): EmitInput {
  return {
    encf: row.encf, ecfType: row.ecf_type, issuedAt: new Date(row.issued_at),
    issuer: { taxId: row.emisor_rnc, name: row.emisor_name, address: EMISOR.address },
    buyer: { taxId: row.ecf_type === "31" ? row.buyer_tax_id : null, name: row.ecf_type === "31" ? row.buyer_name : null },
    amountCents: row.total_cents, itbisCents: row.itbis_cents,
    lines: [{ description: row.description, quantity: row.quantity, unitCents: Math.round(row.net_cents / row.quantity), amountCents: row.net_cents }],
    options: options(row),
    signedPayload: row.signed_xml ? { signedXml: row.signed_xml, signedRfceXml: row.signed_rfce_xml, securityCode: row.security_code, qrUrl: row.qr_url } : undefined,
  };
}

/** Buyer tax id the doctor gave (checkout or the receipts card). */
export async function buyerTaxIdFor(sub: Pick<Sub, "ownerType" | "ownerId" | "buyerTaxId">): Promise<string | null> {
  if (sub.buyerTaxId) return parseTaxId(sub.buyerTaxId)?.id ?? null;
  const v = (await azulStore().getSetting(`ecf-buyer:${sub.ownerType}:${sub.ownerId}`)) as { taxId?: string } | undefined;
  return v?.taxId ? parseTaxId(v.taxId)?.id ?? null : null;
}
/** Validates and saves the buyer's RNC/cédula. */
export async function setBuyerTaxId(ownerType: string, ownerId: string, taxId: string | null, by: string): Promise<string | null> {
  const p = taxId ? parseTaxId(taxId) : null;
  if (taxId && !p) throw Object.assign(new Error("Escribe un RNC de 9 dígitos o una cédula de 11 dígitos."), { status: 400, code: "BAD_TAX_ID" });
  await azulStore().setSetting(`ecf-buyer:${ownerType}:${ownerId}`, { taxId: p?.id ?? null, at: Date.now() }, by);
  return p?.id ?? null;
}

/** Called for every confirmed HandyPay payment. Idempotent per payment. Never throws (logs instead). */
export async function enqueuePlatformEcf(pay: Pay, sub: Sub, opts: { simulated?: boolean; bindings?: EcfBindings | null } = {}): Promise<EcfRow | null> {
  try {
    const b = opts.bindings ?? ecfBindings();
    if (!b || process.env.PLATFORM_ECF_ENABLED === "0") return null;
    if (sub.ownerType !== "doctor" || pay.status !== "approved" || pay.totalCents <= 0 || pay.refundOfId) return null;
    const doctor = getDoctor(sub.ownerId);
    const taxId = await buyerTaxIdFor(sub);
    const found = taxId ? await lookupTaxId(taxId).catch(() => null) : null;
    const rate = getPricingConfig().rate;
    const net = Math.round(pay.subtotalCents * rate), itbis = Math.round(net * 0.18);
    const per = pay.interval === "annual" ? "anual" : "mensual";
    const seats = pay.providerLine === "seats";
    const { row, created } = await insertWithEncf(b.db, {
      id: randomUUID(), payment_id: pay.id, owner_type: sub.ownerType, owner_id: sub.ownerId, environment: platformEnvironment(), simulated: opts.simulated ? 1 : 0,
      ecf_type: taxId ? "31" : "32", emisor_rnc: EMISOR.rnc, emisor_name: EMISOR.name,
      buyer_tax_id: taxId, buyer_name: taxId ? (found?.name ?? doctor?.name ?? null) : (doctor?.name ?? null), buyer_email: sub.billingEmail ?? doctor?.email ?? null,
      description: seats ? `Suscripción DoctoresRD: cuentas de auxiliar (${per})` : `Suscripción DoctoresRD: plan de médico (${per})`,
      quantity: seats ? Math.max(1, pay.auxCount) : 1, currency: (pay.currency ?? "USD").toUpperCase(), rate,
      orig_net_cents: pay.subtotalCents, orig_itbis_cents: pay.itbisCents, orig_total_cents: pay.totalCents,
      net_cents: net, itbis_cents: itbis, total_cents: net + itbis,
      period_start: pay.periodStart?.toISOString() ?? null, period_end: pay.periodEnd?.toISOString() ?? null,
      issued_at: (pay.paidAt ?? new Date()).toISOString(),
    });
    if (created) {
      log.info({ encf: row.encf, type: row.ecf_type, environment: row.environment }, "platform e-CF en cola");
      runInBackground(processOne(row.id, b));
    }
    return row;
  } catch (e) {
    log.error({ err: (e as Error).message }, "platform e-CF: no se pudo encolar (el job lo reintenta)");
    return null;
  }
}

let providerOverride: ((environment: string) => FiscalProvider) | null = null;
/** Test hook: replaces the provider. */
export function setPlatformProviderForTests(f: ((environment: string) => FiscalProvider) | null) { providerOverride = f; }
/** Fiscal provider for an environment. */
function provider(environment: string): FiscalProvider {
  if (providerOverride) return providerOverride(environment);
  if (environment === "demo") return new MockFiscalProvider(); // never used to reach DGII
  return new DgiiFiscalProvider({ origin: "platform", ambiente: environment as DgiiAmbiente });
}

/** Demo-mode signature: clearly marked as a simulation, never a real e-CF. */
const mockSign = (row: EcfRow) => ({ signedXml: `<!-- Simulación (demo): no es un e-CF real --><ECF><eNCF>${row.encf}</eNCF><MontoTotal>${(row.total_cents / 100).toFixed(2)}</MontoTotal></ECF>`, signedRfceXml: null, securityCode: row.encf.slice(-6), qrUrl: `https://ecf.dgii.gov.do/testecf/ConsultaTimbre?ENCF=${row.encf}` });

/** One document: lease → sign once → send / poll → PDF. Safe to call concurrently (fenced). */
export async function processOne(id: string, b: EcfBindings | null = ecfBindings(), now = Date.now()): Promise<EcfRow | null> {
  if (!b) return null;
  const token = randomUUID();
  if (!(await takeLease(b.db, id, token, now, LEASE_MS))) return byId(b.db, id);
  let row = (await byId(b.db, id))!;
  const before = row.status;
  try {
    if (FINAL.includes(row.status)) return row;
    const p = provider(row.environment);
    const doc = emitInput(row);
    let res: EmitResult;
    if (row.environment === "demo") {
      const s = mockSign(row);
      await patch(b.db, id, token, { signed_xml: s.signedXml, security_code: s.securityCode, qr_url: s.qrUrl, signed_at: new Date().toISOString(), status: "firmado" });
      res = { status: "aceptado", trackId: `SIMULADO-${row.encf}` };
    } else if (row.status === "enviado" && row.track_id) {
      res = await p.status(row.track_id, doc);
    } else {
      doc.persistSigned = async (s) => {
        // Durable before authentication: a timeout can never lose (or change) the signed bytes.
        if (!(await patch(b.db, id, token, { signed_xml: s.signedXml, signed_rfce_xml: s.signedRfceXml, security_code: s.securityCode, qr_url: s.qrUrl, signed_at: new Date().toISOString(), status: "firmado" }))) throw new Error("LEASE_PERDIDO");
        row = (await byId(b.db, id))!;
        await storePdf(b, row).catch((e) => log.warn({ err: (e as Error).message }, "platform e-CF: PDF no guardado"));
      };
      res = await p.emit(doc);
    }
    await patch(b.db, id, token, {
      status: res.status, track_id: res.trackId ?? row.track_id, dgii_message: res.reason ?? null, last_error: null,
      attempts: row.attempts + 1, next_attempt_at: res.status === "enviado" ? now + 60_000 : 0,
    });
  } catch (e) {
    const err = e as Error;
    const msg = e instanceof DgiiDataError ? `DATOS: ${err.message}` : e instanceof ProviderTimeout ? "DGII: sin respuesta (se reintenta)" : e instanceof ProviderUnavailable ? `DGII: ${err.message}` : `ERROR: ${err.message}`;
    const n = row.attempts + 1;
    await patch(b.db, id, token, { last_error: msg.slice(0, 500), attempts: n, next_attempt_at: now + BACKOFF_MIN[Math.min(n - 1, BACKOFF_MIN.length - 1)] * 60_000 });
    log.warn({ encf: row.encf, attempts: n, err: msg.slice(0, 200) }, "platform e-CF: intento fallido");
  } finally {
    row = (await byId(b.db, id))!;
    if (row.signed_xml && (!row.pdf_key || row.status !== before)) await storePdf(b, row).catch(() => undefined);
    await patch(b.db, id, token, { lease_token: null, lease_until: 0 });
  }
  return byId(b.db, id);
}

/** Renders and caches the PDF in KV. */
async function storePdf(b: EcfBindings, row: EcfRow): Promise<void> {
  const pdf = await renderEcfPdf(row);
  const key = `pdf/${row.id}`;
  await b.kv.put(key, pdf, { metadata: { encf: row.encf, status: row.status } });
  await patch(b.db, row.id, null, { pdf_key: key, pdf_bytes: pdf.byteLength });
}

/** Cached PDF, rendered on a miss. */
export async function getPdf(b: EcfBindings, row: EcfRow): Promise<Uint8Array> {
  if (row.pdf_key) {
    const v = await b.kv.get(row.pdf_key, "arrayBuffer");
    if (v) return new Uint8Array(v);
  }
  await storePdf(b, row);
  return new Uint8Array((await b.kv.get(`pdf/${row.id}`, "arrayBuffer"))!);
}

let ticking = false;
let lastBackfill = 0;
/** Job: due documents + safety net for payments whose enqueue failed (last 35 days). */
export async function platformEcfTick(now = Date.now()): Promise<number> {
  const b = ecfBindings();
  if (!b || ticking || process.env.PLATFORM_ECF_ENABLED === "0") return 0;
  ticking = true;
  try {
    const st = azulStore();
    const since = now - 35 * 86_400_000;
    // Safety net (Neon read) at most hourly; the D1 queue below is cheap and runs every tick.
    const pays = now - lastBackfill < 3_600_000 ? [] : (lastBackfill = now, await st.listPayments(undefined, 200)).filter((p) => p.provider === "handypay" && p.status === "approved" && p.totalCents > 0 && !p.refundOfId && (p.paidAt?.getTime() ?? 0) >= since);
    for (const p of pays) {
      if (await b.db.prepare("SELECT 1 AS x FROM ecf_docs WHERE payment_id = ?").bind(p.id).first().catch(() => null)) continue;
      const sub = await st.getSubById(p.subscriptionId);
      if (sub) await enqueuePlatformEcf(p, sub);
    }
    const ids = await dueIds(b.db, now);
    for (const id of ids) await processOne(id, b, now);
    return ids.length;
  } finally {
    ticking = false;
  }
}

/** When the next open e-CF is due (ms), or null: lets the Workers host set a DO alarm only while work is pending. */
export async function platformEcfNextDue(): Promise<number | null> {
  const b = ecfBindings();
  if (!b || process.env.PLATFORM_ECF_ENABLED === "0") return null;
  return nextDueAt(b.db).catch(() => null);
}

/** Public (doctor-facing) shape. Never exposes XML bytes inline. */
export function publicEcf(r: EcfRow) {
  return {
    id: r.id, encf: r.encf, ecfType: r.ecf_type, issuedAt: r.issued_at, environment: r.environment, testCopy: isTestCopy(r.environment),
    description: r.description, totalCents: r.total_cents, itbisCents: r.itbis_cents, netCents: r.net_cents, currency: "DOP",
    origTotalCents: r.orig_total_cents, origCurrency: r.currency, rate: r.rate, buyerTaxId: r.buyer_tax_id,
    status: r.status, securityCode: r.security_code, hasXml: !!r.signed_xml, hasPdf: !!r.signed_xml,
  };
}
