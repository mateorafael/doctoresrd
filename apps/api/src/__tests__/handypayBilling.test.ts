/** HandyPay (BILLING_MODE=handypay) con cliente HTTP simulado y webhooks firmados. Nunca toca la red. */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { HP_DOCTOR_ANNUAL_CENTS, HP_DOCTOR_MONTHLY_CENTS, HP_AUXILIAR_MONTHLY_CENTS, HP_AUXILIAR_ANNUAL_CENTS, hpQuote, splitItbisIncluded } from "@doctoresrd/shared";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { MemoryAzulStore, setAzulStoreForTests } from "../azul/store";
import { clearSuspensionCache } from "../azul/suspension";
import { setHandypayTransportForTests, type HpTransport } from "../handypay/client";
import { getHandypayConfig, handypayApiReady, handypayCheckoutReady, handypayConfigProblems } from "../handypay/config";
import { MemoryHpEventStore, setHpEventStoreForTests } from "../handypay/events";
import { signBody, verifySignature } from "../handypay/signature";
import { HandypayError, aggregateStatus, cancelSubscription, processEvent, reconcile, refundPayment, resumeSubscription, startCheckout, syncSeats, portalUrl } from "../handypay/service";
import { parseEvent, invoiceOf, metadataOf, subscriptionIdOf } from "../handypay/adapter";
import { getDoctor } from "../data/fake";
import { getSubscriptionRecord } from "../data/billingStore";
import { billingProvider } from "../services/billingProvider";
import * as F from "./fixtures/handypay/events";

const SECRET = "whsec_test_fixture_secret";
const ENV: Record<string, string> = {
  BILLING_MODE: "handypay", FREE_MODE: "0", HANDYPAY_MODE: "test", HANDYPAY_API_KEY: "hp_test_fixture_key", HANDYPAY_WEBHOOK_SECRET: SECRET,
  FRONTEND_URL: "https://web.test", PUBLIC_API_URL: "https://api.test",
};
const saved: Record<string, string | undefined> = {};
let store: MemoryAzulStore;
let events: MemoryHpEventStore;
type Call = { method: string; path: string; body: Record<string, unknown> | null; auth: string };
let calls: Call[];
let remote: Map<string, Record<string, unknown>>;
let sessionSeq = 0;
let failNext: { status: number; code: string } | null = null;

const transport: HpTransport = async (url, init) => {
  const path = url.replace("https://api.handypay.me/api/v1", "");
  const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : null;
  calls.push({ method: init.method, path, body, auth: init.headers.Authorization });
  if (failNext) {
    const f = failNext;
    failNext = null;
    return { status: f.status, json: { success: false, error: { code: f.code, message: "x" }, request_id: "r" } };
  }
  const ok = (data: unknown) => ({ status: 200, json: { success: true, data, request_id: "r" } });
  if (init.method === "POST" && path === "/subscription-sessions") {
    const id = `cs_test_${++sessionSeq}`;
    return ok({ id, url: `https://checkout.handypay.test/${id}`, metadata: body?.metadata });
  }
  const m = path.match(/^\/subscriptions\/([^/]+)(?:\/(cancel|resume|quantity|portal-session))?$/);
  if (m) {
    const sub = remote.get(m[1]) ?? { id: m[1], status: "active", cancel_at_period_end: false, quantity: 1 };
    if (m[2] === "cancel") sub.cancel_at_period_end = true;
    if (m[2] === "resume") sub.cancel_at_period_end = false;
    if (m[2] === "quantity") sub.quantity = body?.quantity;
    if (m[2] === "portal-session") return ok({ url: `https://portal.handypay.test/${m[1]}` });
    remote.set(m[1], sub);
    return ok(sub);
  }
  if (init.method === "POST" && path === "/refunds") return ok({ id: "re_1", status: "succeeded" });
  return { status: 404, json: { success: false, error: { code: "endpoint_not_found" } } };
};

before(() => {
  for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
});
after(() => {
  for (const k of Object.keys(ENV)) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  setHandypayTransportForTests(null);
  setAzulStoreForTests(null);
  setHpEventStoreForTests(null);
});
beforeEach(() => {
  for (const [k, v] of Object.entries(ENV)) process.env[k] = v;
  store = new MemoryAzulStore();
  setAzulStoreForTests(store);
  events = new MemoryHpEventStore();
  setHpEventStoreForTests(events);
  calls = [];
  remote = new Map();
  failNext = null;
  setHandypayTransportForTests(transport);
  clearSuspensionCache();
});

const doc = { ownerType: "doctor" as const, ownerId: "doc-1" };
const inst = { ownerType: "institution" as const, ownerId: "inst-1" };
const DAY = 86_400_000;

async function checkout(o: typeof doc | typeof inst = doc, interval: "monthly" | "annual" = "monthly") {
  return startCheckout({ ...o, actorId: o.ownerId, interval, acceptTerms: true, email: "dr@example.com" });
}
async function metaFor(o: typeof doc | typeof inst, line: "plan" | "seats"): Promise<F.Meta> {
  const s = (await store.getSub(o.ownerType, o.ownerId))!;
  return { drdSubscriptionId: s.id, ownerType: o.ownerType, ownerId: o.ownerId, line };
}
/** Checkout + webhooks del primer pago del plan del médico. */
async function activeDoctor(at = new Date()) {
  const c = await checkout();
  const meta = await metaFor(doc, "plan");
  assert.equal((await processEvent(F.checkoutCompleted({ sessionId: c.sessionId!, subId: "sub_plan_1", meta, at }))).status, 200);
  assert.equal((await processEvent(F.invoicePaid({ invoiceId: "in_1", subId: "sub_plan_1", amount: HP_DOCTOR_MONTHLY_CENTS, meta, at, pi: "pi_1" }))).status, 200);
  return { c, meta, sub: (await store.getSub("doctor", "doc-1"))! };
}

describe("precios HandyPay (US$ fijos, ITBIS incluido)", () => {
  it("médico US$60/mes y US$648/año; auxiliar US$11.80/mes y US$127.44/año; desglose de ITBIS", () => {
    assert.equal(HP_DOCTOR_MONTHLY_CENTS, 6000);
    assert.equal(HP_DOCTOR_ANNUAL_CENTS, 64800);
    assert.equal(HP_AUXILIAR_MONTHLY_CENTS, 1180);
    assert.equal(HP_AUXILIAR_ANNUAL_CENTS, 12744);
    assert.deepEqual(splitItbisIncluded(6000), { netCents: 5085, itbisCents: 915 });
    assert.deepEqual(splitItbisIncluded(64800), { netCents: 54915, itbisCents: 9885 });
    assert.deepEqual(splitItbisIncluded(1180), { netCents: 1000, itbisCents: 180 });
    assert.deepEqual(splitItbisIncluded(12744), { netCents: 10800, itbisCents: 1944 });
    const q = hpQuote("doctor", 3, "monthly")!;
    assert.equal(q.totalCents, 6000 + 3 * 1180);
    assert.deepEqual(q.lines.map((l) => [l.line, l.quantity, l.unitCents]), [["plan", 1, 6000], ["seats", 3, 1180]]);
    const i = hpQuote("institution", 4, "annual")!;
    assert.equal(i.totalCents, 4 * 12744);
    assert.equal(hpQuote("institution", 0, "monthly")!.totalCents, 0);
  });
});

describe("configuración", () => {
  it("modo derivado del prefijo; llave live con HANDYPAY_MODE=test se rechaza; sin config = no configurado (sin fallar)", () => {
    assert.equal(handypayCheckoutReady(), true);
    process.env.HANDYPAY_API_KEY = "hp_live_should_be_refused";
    assert.equal(handypayApiReady(), false);
    assert.deepEqual(handypayConfigProblems(), ["HANDYPAY_LIVE_KEY_IN_TEST_MODE"]);
    process.env.HANDYPAY_MODE = "live";
    assert.equal(handypayApiReady(), true);
    process.env.HANDYPAY_API_KEY = "hp_test_x";
    assert.deepEqual(handypayConfigProblems(), ["HANDYPAY_TEST_KEY_IN_LIVE_MODE"]);
    process.env.HANDYPAY_MODE = "test";
    delete process.env.HANDYPAY_API_KEY;
    delete process.env.HANDYPAY_WEBHOOK_SECRET;
    assert.deepEqual(handypayConfigProblems(), ["HANDYPAY_API_KEY", "HANDYPAY_WEBHOOK_SECRET"]);
    assert.equal(getHandypayConfig().mode, "test");
    assert.equal(JSON.stringify(handypayConfigProblems()).includes("hp_"), false);
  });
  it("BILLING_MODE: handypay | azul | ninguno", () => {
    assert.equal(billingProvider({ BILLING_MODE: "handypay" }), "handypay");
    assert.equal(billingProvider({ BILLING_MODE: "azul" }), "azul");
    assert.equal(billingProvider({}), null);
  });
  it("sin llave: checkout 503 limpio y sin llamadas", async () => {
    delete process.env.HANDYPAY_API_KEY;
    await assert.rejects(checkout(), (e: HandypayError) => e.code === "HANDYPAY_NOT_CONFIGURED" && e.status === 503);
    process.env.HANDYPAY_API_KEY = "hp_live_x";
    await assert.rejects(checkout(), (e: HandypayError) => e.code === "HANDYPAY_NOT_CONFIGURED");
    assert.equal(calls.length, 0);
  });
});

describe("firma del webhook", () => {
  it("HMAC-SHA256 del cuerpo crudo, tiempo constante, formato estricto", () => {
    const body = Buffer.from('{"id":"evt_1"}');
    const sig = signBody(body, SECRET);
    assert.match(sig, /^sha256=[0-9a-f]{64}$/);
    assert.equal(verifySignature(body, SECRET, sig), true);
    assert.equal(verifySignature(Buffer.from('{"id":"evt_2"}'), SECRET, sig), false);
    assert.equal(verifySignature(body, "otro", sig), false);
    assert.equal(verifySignature(body, SECRET, sig.slice(7)), false);
    assert.equal(verifySignature(body, SECRET, "sha256=zz"), false);
    assert.equal(verifySignature(body, SECRET, undefined), false);
    assert.equal(verifySignature(body, "", sig), false);
  });
});

describe("checkout", () => {
  it("FREE_MODE bloquea el checkout sin llamar a HandyPay", async () => {
    process.env.FREE_MODE = "1";
    await assert.rejects(checkout(), (e: HandypayError) => e.code === "FREE_MODE" && e.status === 409);
    assert.equal(calls.length, 0);
    assert.equal(store.acc.length, 0);
  });
  it("exige términos; institución sin auxiliares no paga", async () => {
    await assert.rejects(startCheckout({ ...doc, actorId: "d", interval: "monthly", acceptTerms: false }), (e: HandypayError) => e.code === "TERMS_REQUIRED");
    await assert.rejects(checkout(inst), (e: HandypayError) => e.code === "NO_CHARGE");
    assert.equal(calls.length, 0);
  });
  it("médico: sesión inline US$60/mes ×1 con metadatos y URLs de www; llave solo en el header", async () => {
    const c = await checkout();
    assert.equal(c.url, "https://checkout.handypay.test/cs_test_" + sessionSeq);
    const call = calls[0];
    assert.equal(call.path, "/subscription-sessions");
    assert.equal(call.auth, "Bearer hp_test_fixture_key");
    assert.equal(JSON.stringify(call.body).includes("hp_test_"), false);
    assert.equal(call.body!.amount_cents, 6000);
    assert.equal(call.body!.currency, "usd");
    assert.equal(call.body!.interval, "month");
    assert.equal(call.body!.quantity, 1);
    assert.equal(call.body!.success_url, "https://web.test/area?seccion=plan&pago=procesando");
    assert.equal(call.body!.cancel_url, "https://web.test/area?seccion=plan&pago=cancel");
    const s = (await store.getSub("doctor", "doc-1"))!;
    assert.deepEqual(call.body!.metadata, { drdSubscriptionId: s.id, ownerType: "doctor", ownerId: "doc-1", line: "plan", plan: "doctor", interval: "monthly", quantity: "1" });
    assert.equal(s.provider, "handypay");
    assert.equal(s.status, "pending");
    assert.equal(store.acc.length, 1);
  });
  it("anual: US$648 /year", async () => {
    await checkout(doc, "annual");
    assert.equal(calls[0].body!.amount_cents, 64800);
    assert.equal(calls[0].body!.interval, "year");
  });
  it("doble clic reutiliza la sesión abierta (no crea una segunda suscripción)", async () => {
    const a = await checkout();
    const b = await checkout();
    assert.equal(b.reused, true);
    assert.equal(b.url, a.url);
    assert.equal(calls.filter((c) => c.path === "/subscription-sessions").length, 1);
  });
  it("institución: auxiliares como cantidad (US$11.80 × n)", async () => {
    store.aux.set("institution:inst-1", 4);
    const c = await checkout(inst);
    assert.equal(c.line, "seats");
    assert.equal(calls[0].body!.amount_cents, 1180);
    assert.equal(calls[0].body!.quantity, 4);
    assert.match(String(calls[0].body!.success_url), /\/instituciones\/ingresar\?seccion=pagos&pago=procesando$/);
  });
  it("médico activo con auxiliares: segunda línea de asientos en la misma frecuencia", async () => {
    await activeDoctor();
    store.aux.set("doctor:doc-1", 2);
    const c = await checkout(doc, "annual");
    assert.equal(c.line, "seats");
    const last = calls[calls.length - 1];
    assert.equal(last.body!.amount_cents, 1180); // sigue la frecuencia mensual del plan
    assert.equal(last.body!.quantity, 2);
    assert.equal((await checkout()).reused, true);
    // tras pagar la línea de asientos ya no queda nada por cobrar
    const meta = await metaFor(doc, "seats");
    await processEvent(F.checkoutCompleted({ sessionId: c.sessionId!, subId: "sub_seats_doc", meta }));
    await processEvent(F.invoicePaid({ invoiceId: "in_sd", subId: "sub_seats_doc", amount: 2360, quantity: 2, meta }));
    const s = (await store.getSub("doctor", "doc-1"))!;
    assert.equal(s.status, "active");
    assert.equal(s.hpSeatsStatus, "active");
    await assert.rejects(checkout(), (e: HandypayError) => e.code === "ALREADY_ACTIVE");
  });
  it("activo sin auxiliares: ALREADY_ACTIVE", async () => {
    await activeDoctor();
    await assert.rejects(checkout(), (e: HandypayError) => e.code === "ALREADY_ACTIVE");
  });
});

describe("webhooks → estado", () => {
  it("invoice.paid: pago registrado, recibo interno DRD-R- no fiscal, activo y caché legado sincronizado", async () => {
    const { sub } = await activeDoctor();
    assert.equal(sub.status, "active");
    assert.equal(sub.hpPlanSubId, "sub_plan_1");
    assert.equal(sub.hpPlanStatus, "active");
    assert.ok(sub.currentPeriodEnd && sub.currentPeriodEnd.getTime() > Date.now() + 20 * DAY);
    const pays = await store.listPayments(sub.id);
    assert.equal(pays.length, 1);
    const p = pays[0];
    assert.equal(p.status, "approved");
    assert.equal(p.currency, "USD");
    assert.equal(p.provider, "handypay");
    assert.equal(p.totalCents, 6000);
    assert.equal(p.subtotalCents, 5085);
    assert.equal(p.itbisCents, 915);
    assert.equal(p.providerRef, "pi_1");
    assert.match(p.receiptNumber!, /^DRD-R-\d{8}-/);
    assert.equal(p.invoiceKind, "receipt");
    const d = getDoctor("doc-1");
    if (d) assert.equal(d.subscriptionStatus, "active");
    assert.equal(getSubscriptionRecord("doc-1").plan, "monthly");
  });
  it("evento duplicado: 200 sin efectos dobles", async () => {
    const { meta } = await activeDoctor();
    const e = F.invoicePaid({ invoiceId: "in_dup", subId: "sub_plan_1", amount: 6000, meta, pi: "pi_dup" });
    const a = await processEvent(e);
    const b = await processEvent(e);
    assert.equal(a.body.result, "paid");
    assert.equal(b.body.duplicate, true);
    // misma factura con otro id de evento (reentrega distinta): idempotente por factura
    const c = await processEvent({ ...e, id: "evt_other" });
    assert.equal(c.body.result, "duplicate_invoice");
    const s = (await store.getSub("doctor", "doc-1"))!;
    assert.equal((await store.listPayments(s.id)).filter((p) => p.orderNumber === "HP-in_dup").length, 1);
  });
  it("forma plana (data sin object) también se entiende (ambigüedad A1)", async () => {
    const c = await checkout();
    const meta = await metaFor(doc, "plan");
    await processEvent(F.checkoutCompleted({ sessionId: c.sessionId!, subId: "sub_flat", meta }));
    const r = await processEvent(F.invoicePaid({ invoiceId: "in_flat", subId: "sub_flat", amount: 6000, meta, flat: true }));
    assert.equal(r.body.result, "paid");
  });
  it("pagado → fallido → pagado: past_due con aviso, luego activo; gracia → suspensión de solo lectura", async () => {
    const t0 = new Date(Date.now() - 40 * DAY);
    const { meta } = await activeDoctor(t0);
    const t1 = new Date(Date.now() - 9 * DAY);
    await processEvent(F.invoiceFailed({ invoiceId: "in_2", subId: "sub_plan_1", amount: 6000, meta, at: t1 }));
    let s = (await store.getSub("doctor", "doc-1"))!;
    assert.equal(s.status, "suspended"); // 9 días > 7 de gracia
    assert.equal(s.hpPlanStatus, "past_due");
    // pago tras actualizar tarjeta en el portal
    await processEvent(F.invoicePaid({ invoiceId: "in_2", subId: "sub_plan_1", amount: 6000, meta, at: new Date(), pi: "pi_2" }));
    s = (await store.getSub("doctor", "doc-1"))!;
    assert.equal(s.status, "active");
    assert.equal(s.pastDueSince, null);
    assert.equal(s.failedAttempts, 0);
  });
  it("fallo reciente: past_due (no suspendido); el cron suspende al vencer la gracia", async () => {
    const { meta } = await activeDoctor(new Date(Date.now() - 31 * DAY));
    await processEvent(F.invoiceFailed({ invoiceId: "in_3", subId: "sub_plan_1", amount: 6000, meta, at: new Date(Date.now() - DAY) }));
    let s = (await store.getSub("doctor", "doc-1"))!;
    assert.equal(s.status, "past_due");
    remote.set("sub_plan_1", { id: "sub_plan_1", status: "past_due", cancel_at_period_end: false, quantity: 1 });
    const rep = await reconcile(new Date(Date.now() + 8 * DAY));
    s = (await store.getSub("doctor", "doc-1"))!;
    assert.equal(s.status, "suspended");
    assert.equal(rep.suspended, 1);
    // el cron solo hace GET (nunca crea cobros)
    assert.ok(calls.filter((c) => c.path.startsWith("/subscriptions/")).every((c) => c.method === "GET"));
    assert.equal(calls.some((c) => c.path === "/payment-sessions" || c.path === "/payment-intents"), false);
  });
  it("fuera de orden: un invoice.paid viejo no deshace un fallo más nuevo; el pago sí se registra", async () => {
    const { meta } = await activeDoctor(new Date(Date.now() - 31 * DAY));
    const tFail = new Date(Date.now() - 60_000);
    await processEvent(F.invoiceFailed({ invoiceId: "in_4", subId: "sub_plan_1", amount: 6000, meta, at: tFail }));
    await processEvent(F.invoicePaid({ invoiceId: "in_old", subId: "sub_plan_1", amount: 6000, meta, at: new Date(tFail.getTime() - 3600_000) }));
    const s = (await store.getSub("doctor", "doc-1"))!;
    assert.equal(s.status, "past_due");
    assert.ok((await store.listPayments(s.id)).some((p) => p.orderNumber === "HP-in_old"));
  });
  it("fuera de orden: invoice.paid antes de checkout.session.completed (sin metadatos) se reproduce al enlazar", async () => {
    const c = await checkout();
    const meta = await metaFor(doc, "plan");
    const early = await processEvent(F.invoicePaid({ invoiceId: "in_early", subId: "sub_late", amount: 6000 }));
    assert.equal(early.body.result, "unmatched");
    assert.equal((await store.getSub("doctor", "doc-1"))!.status, "pending");
    await processEvent(F.checkoutCompleted({ sessionId: c.sessionId!, subId: "sub_late", meta: undefined }));
    void meta;
    const s = (await store.getSub("doctor", "doc-1"))!;
    assert.equal(s.hpPlanSubId, "sub_late");
    assert.equal(s.status, "active");
    assert.equal((await store.listPayments(s.id)).filter((p) => p.orderNumber === "HP-in_early").length, 1);
  });
  it("cancelar al final del periodo / reanudar (API) y subscription.deleted → cancelado", async () => {
    const { meta } = await activeDoctor();
    let s = await cancelSubscription(doc);
    assert.equal(s.cancelAtPeriodEnd, true);
    assert.ok(calls.some((c) => c.method === "POST" && c.path === "/subscriptions/sub_plan_1/cancel"));
    s = await resumeSubscription(doc);
    assert.equal(s.cancelAtPeriodEnd, false);
    assert.ok(calls.some((c) => c.path === "/subscriptions/sub_plan_1/resume"));
    await processEvent(F.subscriptionEvent("updated", { subId: "sub_plan_1", status: "active", cancelAtPeriodEnd: true, meta }));
    assert.equal((await store.getSub("doctor", "doc-1"))!.cancelAtPeriodEnd, true);
    await processEvent(F.subscriptionEvent("deleted", { subId: "sub_plan_1", status: "canceled", meta }));
    s = (await store.getSub("doctor", "doc-1"))!;
    assert.equal(s.status, "canceled");
    assert.equal(s.hpPlanStatus, "canceled");
    const d = getDoctor("doc-1");
    if (d) assert.equal(d.subscriptionStatus, "canceled");
  });
  it("subscription.deleted por falta de pago → suspendido (solo lectura), no cancelado", async () => {
    const { meta } = await activeDoctor(new Date(Date.now() - 31 * DAY));
    await processEvent(F.invoiceFailed({ invoiceId: "in_5", subId: "sub_plan_1", amount: 6000, meta, at: new Date(Date.now() - 2 * DAY) }));
    await processEvent(F.subscriptionEvent("deleted", { subId: "sub_plan_1", status: "canceled", meta }));
    assert.equal((await store.getSub("doctor", "doc-1"))!.status, "suspended");
  });
  it("charge.refunded: fila de reembolso DRD-NC y original reembolsado (idempotente)", async () => {
    await activeDoctor();
    const e = F.chargeRefunded({ pi: "pi_1", amount: 6000 });
    assert.equal((await processEvent(e)).body.result, "refunded");
    await processEvent({ ...e, id: "evt_refund_again" });
    const s = (await store.getSub("doctor", "doc-1"))!;
    const pays = await store.listPayments(s.id);
    const refunds = pays.filter((p) => p.kind === "refund");
    assert.equal(refunds.length, 1);
    assert.equal(refunds[0].totalCents, -6000);
    assert.equal(refunds[0].itbisCents, -915);
    assert.match(refunds[0].receiptNumber!, /^DRD-NC-/);
    assert.equal(pays.find((p) => p.orderNumber === "HP-in_1")!.status, "refunded");
  });
  it("evento desconocido: 200 ignorado; evento del futuro o malformado: 400", async () => {
    assert.equal((await processEvent({ id: "evt_x", type: "charge.dispute.created", created: Math.floor(Date.now() / 1000), data: { object: {} } })).body.ignored, true);
    assert.equal((await processEvent({ id: "evt_f", type: "invoice.paid", created: Math.floor(Date.now() / 1000) + 3600, data: { object: {} } })).status, 400);
    assert.equal((await processEvent({ type: "invoice.paid" })).status, 400);
  });
  it("metadatos de otra cuenta no mueven una suscripción ajena", async () => {
    await activeDoctor();
    const s = (await store.getSub("doctor", "doc-1"))!;
    const r = await processEvent(F.invoiceFailed({ invoiceId: "in_evil", subId: "sub_x", amount: 1, meta: { drdSubscriptionId: s.id, ownerType: "doctor", ownerId: "doc-2", line: "plan" } }));
    assert.equal(r.body.result, "unmatched");
    assert.equal((await store.getSub("doctor", "doc-1"))!.status, "active");
  });
});

describe("asientos (cantidad) y portal", () => {
  it("cambio de auxiliares: PATCH quantity con proration none; 0 → cancelar al final del periodo", async () => {
    store.aux.set("institution:inst-1", 2);
    const c = await checkout(inst);
    const meta = await metaFor(inst, "seats");
    await processEvent(F.checkoutCompleted({ sessionId: c.sessionId!, subId: "sub_seats_1", meta }));
    await processEvent(F.invoicePaid({ invoiceId: "in_s1", subId: "sub_seats_1", amount: 2 * 1180, quantity: 2, meta }));
    let s = (await store.getSub("institution", "inst-1"))!;
    assert.equal(s.status, "active");
    assert.equal(s.hpSeatQty, 2);
    const p = (await store.listPayments(s.id))[0];
    assert.equal(p.auxCount, 2);
    assert.equal(p.auxCents, 2000);
    store.aux.set("institution:inst-1", 5);
    assert.deepEqual(await syncSeats(inst), { action: "updated", quantity: 5 });
    const patch = calls.find((x) => x.method === "PATCH")!;
    assert.equal(patch.path, "/subscriptions/sub_seats_1/quantity");
    assert.deepEqual(patch.body, { quantity: 5, proration_behavior: "none" });
    s = (await store.getSub("institution", "inst-1"))!;
    assert.equal(s.hpSeatQty, 5);
    assert.deepEqual(await syncSeats(inst), { action: "none", quantity: 5 });
    store.aux.set("institution:inst-1", 0);
    assert.equal((await syncSeats(inst)).action, "canceled");
    assert.ok(calls.some((x) => x.path === "/subscriptions/sub_seats_1/cancel"));
  });
  it("portal de HandyPay para actualizar tarjeta", async () => {
    await activeDoctor();
    assert.equal(await portalUrl(doc), "https://portal.handypay.test/sub_plan_1");
  });
  it("atrasado: el checkout manda al portal (nunca crea una segunda suscripción)", async () => {
    const { meta } = await activeDoctor(new Date(Date.now() - 31 * DAY));
    await processEvent(F.invoiceFailed({ invoiceId: "in_6", subId: "sub_plan_1", amount: 6000, meta }));
    await assert.rejects(checkout(), (e: HandypayError) => e.code === "USE_PORTAL");
  });
});

describe("reembolso admin", () => {
  it("POST /refunds con payment_intent, reserva previa, idempotente", async () => {
    const { sub } = await activeDoctor();
    const p = (await store.listPayments(sub.id))[0];
    const out = await refundPayment(p.id, "admin@test");
    assert.equal(out.status, "refunded");
    const rc = calls.filter((c) => c.path === "/refunds");
    assert.equal(rc.length, 1);
    assert.deepEqual(rc[0].body, { payment_intent: "pi_1", reason: "requested_by_customer" });
    // el webhook posterior no duplica
    await processEvent(F.chargeRefunded({ pi: "pi_1", amount: 6000 }));
    assert.equal((await store.listPayments(sub.id)).filter((x) => x.kind === "refund").length, 1);
    assert.equal((await refundPayment(p.id, "admin@test")).status, "refunded");
    assert.equal(calls.filter((c) => c.path === "/refunds").length, 1);
  });
  it("timeout/5xx: queda incierto y no se reintenta a ciegas", async () => {
    const { sub } = await activeDoctor();
    const p = (await store.listPayments(sub.id))[0];
    failNext = { status: 502, code: "stripe_error" };
    await assert.rejects(refundPayment(p.id, "a"), (e: HandypayError) => e.code === "REFUND_FAILED");
    await assert.rejects(refundPayment(p.id, "a"), (e: HandypayError) => e.code === "REFUND_UNCERTAIN");
    assert.equal(calls.filter((c) => c.path === "/refunds").length, 1);
  });
});

describe("estado agregado", () => {
  it("línea de auxiliares atrasada atrasa al médico; ambas activas = activo", () => {
    const base = { ownerType: "doctor", status: "active", hpPlanStatus: "active", hpSeatsStatus: "active", hpSeatsSubId: "s", pastDueSince: null } as const;
    assert.equal(aggregateStatus(base), "active");
    assert.equal(aggregateStatus({ ...base, hpSeatsStatus: "past_due", pastDueSince: new Date() }), "past_due");
    assert.equal(aggregateStatus({ ...base, hpSeatsStatus: "canceled" }), "active");
    assert.equal(aggregateStatus({ ...base, hpPlanStatus: "canceled", hpSeatsSubId: null }), "canceled");
  });
});

describe("adaptador", () => {
  it("metadatos en subscription_details / parent / línea; id de suscripción", () => {
    const e = parseEvent({ id: "e", type: "invoice.paid", created: 1, data: { object: { id: "in", parent: { subscription_details: { subscription: "sub_9", metadata: { drdSubscriptionId: "x", line: "seats" } } } } } })!;
    assert.equal(subscriptionIdOf(e.object), "sub_9");
    assert.equal(metadataOf(e.object).line, "seats");
    assert.equal(invoiceOf(e.object).subscriptionId, "sub_9");
  });
});

describe("HTTP", () => {
  async function withApp(fn: (base: string) => Promise<void>) {
    const server: Server = await new Promise((r) => { const s = createApp().listen(0, "127.0.0.1", () => r(s)); });
    try {
      await fn(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
    } finally {
      server.close();
    }
  }
  const auth = (id: string) => ({ Authorization: `Bearer ${signToken({ sub: id, role: "doctor", email: `${id}@example.com` })}`, "Content-Type": "application/json" });
  const post = (base: string, raw: string, sig?: string) =>
    fetch(`${base}/billing/handypay/webhook`, { method: "POST", headers: { "Content-Type": "application/json", ...(sig ? { "X-HandyPay-Signature": sig } : {}) }, body: raw });

  it("webhook: firma válida 200; inválida 401; sin firma 401; duplicado 200; sin secreto 503", async () => {
    const c = await checkout();
    const meta = await metaFor(doc, "plan");
    await withApp(async (base) => {
      const raw = JSON.stringify(F.checkoutCompleted({ sessionId: c.sessionId!, subId: "sub_http", meta }));
      assert.equal((await post(base, raw, signBody(raw, SECRET))).status, 200);
      const dup = await post(base, raw, signBody(raw, SECRET));
      assert.equal(dup.status, 200);
      assert.equal((await dup.json()).duplicate, true);
      assert.equal((await post(base, raw, signBody(raw + " ", SECRET))).status, 401);
      assert.equal((await post(base, raw, signBody(raw, "wrong"))).status, 401);
      assert.equal((await post(base, raw)).status, 401);
      // el cuerpo crudo exacto se firma: reformatear el JSON invalida la firma
      const reformatted = JSON.stringify(JSON.parse(raw), null, 2);
      assert.equal((await post(base, reformatted, signBody(raw, SECRET))).status, 401);
      delete process.env.HANDYPAY_WEBHOOK_SECRET;
      assert.equal((await post(base, raw, signBody(raw, SECRET))).status, 503);
    });
    assert.equal((await store.getSub("doctor", "doc-1"))!.hpPlanSubId, "sub_http");
  });
  it("GET /billing/handypay: precios US$ con ITBIS incluido, anual visible; checkout devuelve URL de HandyPay", async () => {
    await withApp(async (base) => {
      const g = await fetch(`${base}/billing/handypay`, { headers: auth("doc-7") });
      assert.equal(g.status, 200);
      const b = await g.json();
      assert.equal(b.provider, "handypay");
      assert.equal(b.available, true);
      assert.equal(b.annualEnabled, true);
      assert.equal(b.quotes.monthly.totalCents, 6000);
      assert.equal(b.quotes.annual.totalCents, 64800);
      assert.equal(JSON.stringify(b).includes("hp_test_"), false);
      const r = await fetch(`${base}/billing/handypay/checkout`, { method: "POST", headers: auth("doc-7"), body: JSON.stringify({ interval: "monthly", acceptTerms: true, termsVersion: "1.3" }) });
      assert.equal(r.status, 200);
      assert.match((await r.json()).url, /^https:\/\/checkout\.handypay\.test\//);
      const p = await fetch(`${base}/billing/pricing`);
      const pr = await p.json();
      assert.equal(pr.billingMode, "handypay");
      assert.equal(pr.handypay.doctor.monthlyCents, 6000);
      assert.equal(pr.handypay.doctor.annualCents, 64800);
      // Sin tasa fijada (solo el valor por defecto del código): la web no muestra equivalente en RD$.
      assert.equal(pr.rateSource, "default");
      assert.equal(pr.rateSet, false);
    });
  });
  it("GET /billing/pricing: rateSet solo con tasa BCRD fijada por el admin (o env), con su fecha", async () => {
    const { setPricingOverride } = await import("../services/pricingConfig");
    const saved = { r: process.env.USD_DOP_RATE, d: process.env.USD_DOP_RATE_DATE };
    try {
      await withApp(async (base) => {
        process.env.USD_DOP_RATE = "63"; process.env.USD_DOP_RATE_DATE = "2026-11-09";
        let pr = await (await fetch(`${base}/billing/pricing`)).json();
        assert.deepEqual([pr.rateSource, pr.rateSet, pr.rate, pr.rateDate], ["env", true, 63, "2026-11-09"]);
        setPricingOverride({ rate: 63, rateDate: "2026-11-10" });
        pr = await (await fetch(`${base}/billing/pricing`)).json();
        assert.deepEqual([pr.rateSource, pr.rateSet, pr.rate, pr.rateDate], ["admin", true, 63, "2026-11-10"]);
      });
    } finally {
      setPricingOverride(null);
      if (saved.r === undefined) delete process.env.USD_DOP_RATE; else process.env.USD_DOP_RATE = saved.r;
      if (saved.d === undefined) delete process.env.USD_DOP_RATE_DATE; else process.env.USD_DOP_RATE_DATE = saved.d;
    }
  });
  it("FREE_MODE: checkout HTTP 409", async () => {
    process.env.FREE_MODE = "1";
    await withApp(async (base) => {
      const r = await fetch(`${base}/billing/handypay/checkout`, { method: "POST", headers: auth("doc-8"), body: JSON.stringify({ interval: "monthly", acceptTerms: true }) });
      assert.equal(r.status, 409);
      assert.equal((await r.json()).code, "FREE_MODE");
    });
    assert.equal(calls.length, 0);
  });
  it("suspendido (HandyPay): escribir 402; leer y pagos siguen", async () => {
    const { sub } = await activeDoctor();
    await store.updateSub(sub.id, { status: "suspended" });
    await withApp(async (base) => {
      const w = await fetch(`${base}/doctors/me`, { method: "PATCH", headers: auth("doc-1"), body: "{}" });
      assert.equal(w.status, 402);
      assert.equal((await fetch(`${base}/billing/handypay`, { headers: auth("doc-1") })).status, 200);
    });
  });
  it("admin sin sesión: 401", async () => {
    await withApp(async (base) => assert.equal((await fetch(`${base}/admin/handypay`)).status, 401));
  });
  it("con BILLING_MODE=azul las rutas HandyPay de cliente no existen, pero el webhook sigue montado (firma obligatoria)", async () => {
    process.env.BILLING_MODE = "azul";
    await withApp(async (base) => {
      const raw = "{}";
      assert.equal((await post(base, raw, signBody(raw, SECRET))).status, 400); // firma válida, evento inválido
      assert.equal((await post(base, raw, signBody(raw, "otro"))).status, 401);
      assert.equal((await fetch(`${base}/billing/handypay`, { headers: auth("doc-7") })).status, 404);
      const p = await (await fetch(`${base}/billing/pricing`)).json();
      assert.equal(p.billingMode, "azul");
    });
  });
  it("sin BILLING_MODE y con secreto: el webhook responde 401 a firma mala y 200 a un evento firmado de una suscripción desconocida, que no activa nada", async () => {
    delete process.env.BILLING_MODE;
    process.env.FREE_MODE = "1"; // producción: FREE_MODE sigue activo
    await withApp(async (base) => {
      const ev = F.invoicePaid({ invoiceId: "in_ghost", subId: "sub_ghost", amount: 6000, meta: { drdSubscriptionId: "no-existe", ownerType: "doctor", ownerId: "doc-1", line: "plan" } });
      const raw = JSON.stringify(ev);
      assert.equal((await post(base, raw, "sha256=" + "0".repeat(64))).status, 401);
      assert.equal((await post(base, raw)).status, 401);
      const ok = await post(base, raw, signBody(raw, SECRET));
      assert.equal(ok.status, 200);
      assert.equal((await ok.json()).result, "unmatched");
      assert.equal((await events.get(ev.id))!.status, "unmatched");
      assert.equal((await post(base, raw, signBody(raw, SECRET))).status, 200); // reentrega: sin efectos dobles
    });
    assert.equal(await store.getSub("doctor", "doc-1"), null);
    assert.equal((await store.listPayments()).length, 0);
    assert.equal((await store.listSubs()).length, 0);
  });
  it("sin secreto de webhook la ruta no existe (404) aunque BILLING_MODE=handypay no esté", async () => {
    delete process.env.BILLING_MODE;
    delete process.env.HANDYPAY_WEBHOOK_SECRET;
    await withApp(async (base) => {
      const raw = "{}";
      assert.equal((await post(base, raw, signBody(raw, SECRET))).status, 404);
    });
  });
});

describe("firma con secreto uuid (utf8 crudo, sin prefijo whsec_)", () => {
  it("HMAC-SHA256 del cuerpo crudo con el secreto como cadena utf8", () => {
    const secret = "219e1060-72fe-414c-8766-3f5a75d109f1";
    const body = Buffer.from('{"id":"evt_1","type":"x","created":1,"data":{}}');
    const hex = createHmac("sha256", Buffer.from(secret, "utf8")).update(body).digest("hex");
    assert.equal(verifySignature(body, secret, `sha256=${hex}`), true);
    // NO se decodifica como base64/hex ni se le quita nada: otras interpretaciones del secreto fallan
    const asBase64 = createHmac("sha256", Buffer.from(secret, "base64")).update(body).digest("hex");
    assert.equal(verifySignature(body, secret, `sha256=${asBase64}`), false);
    assert.equal(verifySignature(body, secret, `sha256=${hex.toUpperCase()}`), true);
    assert.equal(verifySignature(body, secret, hex), false);
  });
});

describe("activación solo con checkout/suscripción (sin invoice.*)", () => {
  it("checkout.session.completed pagado activa, registra el pago y emite recibo; invoice.paid posterior lo adopta sin duplicar", async () => {
    const c = await checkout();
    const meta = await metaFor(doc, "plan");
    const at = new Date();
    remote.set("sub_co", { id: "sub_co", status: "active", cancel_at_period_end: false, quantity: 1, current_period_start: Math.floor(at.getTime() / 1000), current_period_end: Math.floor((at.getTime() + 30 * DAY) / 1000) });
    const r = await processEvent(F.checkoutCompleted({ sessionId: c.sessionId!, subId: "sub_co", meta, at, amount: HP_DOCTOR_MONTHLY_CENTS }));
    assert.equal(r.body.result, "linked_paid");
    const s = (await store.getSub("doctor", "doc-1"))!;
    assert.equal(s.status, "active");
    assert.equal(s.hpPlanStatus, "active");
    assert.equal(s.hpPlanSubId, "sub_co");
    assert.ok(s.currentPeriodEnd && s.currentPeriodEnd.getTime() > Date.now() + 25 * DAY);
    let pays = await store.listPayments(s.id);
    assert.equal(pays.length, 1);
    assert.equal(pays[0].kind, "initial");
    assert.equal(pays[0].totalCents, 6000);
    assert.equal(pays[0].itbisCents, 915);
    assert.equal(pays[0].providerRef, c.sessionId);
    assert.match(pays[0].receiptNumber!, /^DRD-R-/);
    // mismo evento otra vez → sin efectos
    assert.equal((await processEvent(F.checkoutCompleted({ sessionId: c.sessionId!, subId: "sub_co", meta, at, amount: 6000 }))).body.result, "duplicate_invoice");
    assert.equal((await store.listPayments(s.id)).length, 1);
    // la factura del mismo periodo adopta la fila (no duplica ni reenvía recibo) y deja el payment_intent para reembolsos
    const receipt = pays[0].receiptNumber;
    const inv = await processEvent(F.invoicePaid({ invoiceId: "in_co", subId: "sub_co", amount: 6000, meta, at, pi: "pi_co" }));
    assert.equal(inv.status, 200);
    pays = await store.listPayments(s.id);
    assert.equal(pays.length, 1);
    assert.equal(pays[0].orderNumber, "HP-in_co");
    assert.equal(pays[0].providerRef, "pi_co");
    assert.equal(pays[0].receiptNumber, receipt);
    // y la renovación del mes siguiente sí es un pago nuevo
    await processEvent(F.invoicePaid({ invoiceId: "in_co2", subId: "sub_co", amount: 6000, meta, start: new Date(at.getTime() + 30 * DAY), pi: "pi_co2" }));
    assert.equal((await store.listPayments(s.id)).length, 2);
  });
  it("checkout sin pago confirmado solo enlaza (no activa)", async () => {
    const c = await checkout();
    const meta = await metaFor(doc, "plan");
    const r = await processEvent(F.checkoutCompleted({ sessionId: c.sessionId!, subId: "sub_unpaid", meta, amount: 6000, paymentStatus: "unpaid" }));
    assert.equal(r.body.result, "linked");
    const s = (await store.getSub("doctor", "doc-1"))!;
    assert.equal(s.status, "pending");
    assert.equal((await store.listPayments(s.id)).length, 0);
  });
  it("customer.subscription.created/updated activa y updated→past_due marca atraso (sin invoice.*)", async () => {
    const c = await checkout();
    const meta = await metaFor(doc, "plan");
    await processEvent(F.checkoutCompleted({ sessionId: c.sessionId!, subId: "sub_s", meta, paymentStatus: "unpaid" }));
    const t0 = new Date();
    await processEvent(F.subscriptionEvent("created", { subId: "sub_s", status: "active", meta, at: t0, periodEnd: new Date(t0.getTime() + 30 * DAY) }));
    let s = (await store.getSub("doctor", "doc-1"))!;
    assert.equal(s.status, "active");
    await processEvent(F.subscriptionEvent("updated", { subId: "sub_s", status: "past_due", meta, at: new Date(t0.getTime() + 1000) }));
    s = (await store.getSub("doctor", "doc-1"))!;
    assert.equal(s.status, "past_due");
    assert.ok(s.pastDueSince);
    await processEvent(F.subscriptionEvent("updated", { subId: "sub_s", status: "active", meta, at: new Date(t0.getTime() + 2000) }));
    assert.equal((await store.getSub("doctor", "doc-1"))!.status, "active");
    await processEvent(F.subscriptionEvent("deleted", { subId: "sub_s", status: "canceled", meta, at: new Date(t0.getTime() + 3000) }));
    assert.equal((await store.getSub("doctor", "doc-1"))!.status, "canceled");
  });
  it("eventos de suscripción para una suscripción desconocida se aparcan y no activan nada", async () => {
    const r = await processEvent(F.subscriptionEvent("updated", { subId: "sub_nobody", status: "active", meta: { drdSubscriptionId: "x", ownerType: "doctor", ownerId: "doc-1", line: "plan" } }));
    assert.equal(r.body.result, "unmatched");
    assert.equal((await store.listSubs()).length, 0);
    assert.equal((await store.listSettings("hp-unmatched:", true)).length, 1);
  });
});
