/** AZUL (BILLING_MODE=azul) con AZUL simulado: hashes, checkout, retorno, renovación idempotente, dunning, suspensión, cancelación, reembolso, admin. */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createHmac } from "node:crypto";
import type { Server } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { quote } from "@doctoresrd/shared";
import { createApp } from "../app";
import { signToken } from "../middleware/auth";
import { setAzulTransportForTests, type AzulWsResponse } from "../azul/client";
import { requestHash, responseHash, verifyResponseHash } from "../azul/hash";
import {
  AzulError, PAYMENT_TERMS_HASH, RETRY_DAYS, cancelSubscription, handlePaymentPageReturn, markManualPaid, refundPayment, runBillingCycle,
  retryTokenDeletions, savePricingOverride, startCheckout,
} from "../azul/service";
import { getDoctor, isPubliclyListedAt } from "../data/fake";
import { getSubscriptionRecord } from "../data/billingStore";
import { getPaymentGraceUntil } from "../data/planGrace";
import { legacyPlan } from "../azul/legacy";
import { MemoryAzulStore, PrismaAzulStore, setAzulStoreForTests } from "../azul/store";
import { clearSuspensionCache } from "../azul/suspension";
import { getPricingConfig, setPricingOverride } from "../services/pricingConfig";

const KEY = "test-auth-key-123";
const ENV: Record<string, string> = {
  BILLING_MODE: "azul", FREE_MODE: "0", AZUL_ENV: "test", AZUL_MERCHANT_ID: "39038540035", AZUL_MERCHANT_NAME: "DoctoresRD", AZUL_MERCHANT_TYPE: "E-Commerce",
  AZUL_AUTH_KEY: KEY, AZUL_AUTH1: "a1", AZUL_AUTH2: "a2", AZUL_CERT_PATH: "/x.crt", AZUL_KEY_PATH: "/x.key", AZUL_RETURN_BASE_URL: "https://api.test", FRONTEND_URL: "https://web.test",
};
const saved: Record<string, string | undefined> = {};
let store: MemoryAzulStore;
let calls: Array<{ url: string; body: Record<string, unknown> }>;
let reply: (url: string, body: Record<string, unknown>) => AzulWsResponse;
const OK = (): AzulWsResponse => ({ IsoCode: "00", ResponseMessage: "APROBADA", AuthorizationCode: "OK1234", RRN: "123", AzulOrderId: "998877" });
const DECLINE = (): AzulWsResponse => ({ IsoCode: "51", ResponseMessage: "DECLINADA", ErrorDescription: "" });

before(() => {
  for (const [k, v] of Object.entries(ENV)) { saved[k] = process.env[k]; process.env[k] = v; }
  setPricingOverride({ rate: 60, rateDate: "2026-10-30", annualMonths: 10 });
});
after(() => {
  for (const k of Object.keys(ENV)) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  setAzulTransportForTests(null);
  setAzulStoreForTests(null);
  setPricingOverride(null);
});
beforeEach(() => {
  store = new MemoryAzulStore();
  setAzulStoreForTests(store);
  calls = [];
  reply = () => OK();
  setAzulTransportForTests(async (url, body) => (calls.push({ url, body }), reply(url, body)));
  clearSuspensionCache();
});

const doc = { ownerType: "doctor" as const, ownerId: "doc-1" };
const inst = { ownerType: "institution" as const, ownerId: "inst-1" };

function signedReturn(orderNumber: string, amount: string, extra: Record<string, string> = {}) {
  const q: Record<string, string> = {
    OrderNumber: orderNumber, Amount: amount, AuthorizationCode: "A1B2C3", DateTime: "20261031120000", ResponseCode: "ISO8583", IsoCode: "00",
    ResponseMessage: "APROBADA", ErrorDescription: "", RRN: "000111", AzulOrderId: "445566", DataVaultToken: "TOK-ABC", DataVaultExpiration: "202912",
    DataVaultBrand: "VISA", CardNumber: "411111******1111", ...extra,
  };
  q.AuthHash = responseHash(q, KEY);
  return q;
}

async function activeDoctor(email = "dr@example.com") {
  const c = await startCheckout({ ...doc, actorId: "doc-1", interval: "monthly", acceptTerms: true, email });
  const out = await handlePaymentPageReturn("approved", signedReturn(c.orderNumber, c.fields.Amount));
  assert.equal(out.outcome, "approved");
  return (await store.getSub("doctor", "doc-1"))!;
}

describe("AZUL hashes", () => {
  it("request AuthHash = HMAC-SHA512(UTF-16LE de la cadena + AuthKey), hex minúsculas", () => {
    const r = { MerchantId: "1", MerchantName: "N", MerchantType: "E", CurrencyCode: "$", OrderNumber: "O", Amount: "100", ITBIS: "18", ApprovedUrl: "a", DeclinedUrl: "d", CancelUrl: "c",
      UseCustomField1: "0", CustomField1Label: "", CustomField1Value: "", UseCustomField2: "0", CustomField2Label: "", CustomField2Value: "" };
    const want = createHmac("sha512", KEY).update(Buffer.from("1NE$O10018adc00" + KEY, "utf16le")).digest("hex");
    assert.equal(requestHash(r, KEY), want);
    assert.match(want, /^[0-9a-f]{128}$/);
  });
  it("respuesta: válida, alterada y sin hash", () => {
    const q = signedReturn("X1", "5310");
    assert.equal(verifyResponseHash(q, KEY), true);
    assert.equal(verifyResponseHash({ ...q, Amount: "1" }, KEY), false);
    assert.equal(verifyResponseHash({ ...q, AuthHash: "" }, KEY), false);
    assert.equal(verifyResponseHash(q, "otra"), false);
  });
});

describe("AZUL checkout + retorno", () => {
  it("exige aceptar términos; FREE_MODE bloquea; institución sin auxiliares no paga", async () => {
    await assert.rejects(startCheckout({ ...doc, actorId: "d", interval: "monthly", acceptTerms: false }), (e: AzulError) => e.code === "TERMS_REQUIRED");
    process.env.FREE_MODE = "1";
    await assert.rejects(startCheckout({ ...doc, actorId: "d", interval: "monthly", acceptTerms: true }), (e: AzulError) => e.code === "FREE_MODE");
    process.env.FREE_MODE = "0";
    await assert.rejects(startCheckout({ ...inst, actorId: "u", interval: "monthly", acceptTerms: true }), (e: AzulError) => e.code === "NO_CHARGE");
    assert.equal(store.acc.length, 0);
  });
  it("doctor: Payment Page con SaveToDataVault=1, monto en centavos, hash válido, aceptación guardada", async () => {
    store.aux.set("doctor:doc-1", 2);
    const c = await startCheckout({ ...doc, actorId: "doc-1", interval: "monthly", acceptTerms: true, email: "dr@example.com", ip: "1.2.3.4" });
    const q = quote("doctor", 2, "monthly", getPricingConfig());
    assert.equal(c.fields.Amount, String(q.totalCents));
    assert.equal(c.fields.ITBIS, String(q.itbisCents));
    assert.equal(q.planCents, 270000); // 45 × 60
    assert.equal(q.auxCents, 120000); // 2 × 10 × 60
    assert.equal(q.itbisCents, 70200);
    assert.equal(c.fields.SaveToDataVault, "1");
    assert.equal(c.action, "https://pruebas.azul.com.do/PaymentPage/");
    assert.equal(c.fields.ApprovedUrl, "https://api.test/billing/azul/return/approved");
    const { AuthHash, SaveToDataVault, Locale, ...req } = c.fields;
    void SaveToDataVault; void Locale;
    assert.equal(AuthHash, requestHash(req as never, KEY));
    assert.equal(store.acc[0].hash, PAYMENT_TERMS_HASH);
    assert.equal(store.acc[0].version, "1.3");
    assert.notEqual(store.acc[0].ipHash, "1.2.3.4");
  });
  it("retorno aprobado: activa, guarda solo token/últimos 4/marca/vencimiento y recibo; repetir es idempotente", async () => {
    const s = await activeDoctor();
    assert.equal(s.status, "active");
    assert.equal(s.dataVaultToken, "TOK-ABC");
    assert.equal(s.cardLast4, "1111");
    assert.equal(s.cardBrand, "VISA");
    assert.equal(s.tokenExpiry, "202912");
    const [p] = await store.listPayments(s.id);
    assert.equal(p.status, "approved");
    assert.match(p.receiptNumber!, /^DRD-R-\d{8}-/);
    assert.equal(p.invoiceKind, "receipt");
    assert.equal(JSON.stringify([...store.subs.values()]).includes("411111"), false);
    const again = await handlePaymentPageReturn("approved", signedReturn(p.orderNumber, String(p.totalCents)));
    assert.equal(again.outcome, "approved");
    assert.equal((await store.listPayments(s.id)).length, 1);
  });
  it("retorno con hash o monto alterado no activa nada", async () => {
    const c = await startCheckout({ ...doc, actorId: "doc-1", interval: "monthly", acceptTerms: true });
    const bad = { ...signedReturn(c.orderNumber, c.fields.Amount), ResponseMessage: "APROBADA!" };
    assert.equal((await handlePaymentPageReturn("approved", bad)).outcome, "invalid");
    assert.equal((await handlePaymentPageReturn("approved", signedReturn(c.orderNumber, "1"))).outcome, "invalid");
    assert.equal((await store.getSub("doctor", "doc-1"))!.status, "pending");
  });
  it("rechazado y cancelado", async () => {
    const c = await startCheckout({ ...doc, actorId: "doc-1", interval: "annual", acceptTerms: true });
    assert.equal((await handlePaymentPageReturn("declined", signedReturn(c.orderNumber, c.fields.Amount, { IsoCode: "51", ResponseMessage: "DECLINADA" }))).outcome, "declined");
    const c2 = await startCheckout({ ...doc, actorId: "doc-1", interval: "annual", acceptTerms: true });
    assert.equal((await handlePaymentPageReturn("cancel", { OrderNumber: c2.orderNumber })).outcome, "canceled");
  });
});

describe("AZUL renovación (cron)", () => {
  it("cobra por token con MerchantInitiatedIndicator, cuenta auxiliares al cierre y no cobra dos veces", async () => {
    const s = await activeDoctor();
    store.aux.set("doctor:doc-1", 3);
    const end = s.currentPeriodEnd!;
    const rep = await runBillingCycle(new Date(end.getTime() + 1000));
    assert.equal(rep.charged, 1);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\?ProcessPost$/);
    assert.equal(calls[0].body.DataVaultToken, "TOK-ABC");
    assert.equal(calls[0].body.MerchantInitiatedIndicator, "1");
    assert.equal(calls[0].body.TrxType, "Sale");
    assert.equal(calls[0].body.CardNumber, "");
    assert.equal(calls[0].body.Amount, String(quote("doctor", 3, "monthly", getPricingConfig()).totalCents));
    const s2 = (await store.getSub("doctor", "doc-1"))!;
    assert.ok(s2.currentPeriodEnd! > end);
    const rep2 = await runBillingCycle(new Date(end.getTime() + 2000));
    assert.equal(rep2.charged, 0);
    assert.equal(calls.length, 1);
  });
  it("dunning: reintentos días 1, 3 y 7; luego suspendida", async () => {
    const s = await activeDoctor();
    reply = () => DECLINE();
    const t0 = s.currentPeriodEnd!.getTime() + 1000;
    await runBillingCycle(new Date(t0));
    let cur = (await store.getSub("doctor", "doc-1"))!;
    assert.equal(cur.status, "past_due");
    assert.equal(cur.nextRetryAt!.getTime(), t0 + RETRY_DAYS[0] * 86_400_000);
    await runBillingCycle(new Date(t0 + 3600_000)); // aún no toca
    assert.equal(calls.length, 1);
    for (const d of RETRY_DAYS) await runBillingCycle(new Date(t0 + d * 86_400_000));
    cur = (await store.getSub("doctor", "doc-1"))!;
    assert.equal(calls.length, 4);
    assert.equal(cur.status, "suspended");
    assert.equal(cur.nextRetryAt, null);
    await runBillingCycle(new Date(t0 + 30 * 86_400_000));
    assert.equal(calls.length, 4);
  });
  it("past_due que se recupera en el reintento vuelve a active", async () => {
    const s = await activeDoctor();
    let n = 0;
    reply = () => (n++ === 0 ? DECLINE() : OK());
    const t0 = s.currentPeriodEnd!.getTime() + 1000;
    await runBillingCycle(new Date(t0));
    await runBillingCycle(new Date(t0 + 86_400_000));
    const cur = (await store.getSub("doctor", "doc-1"))!;
    assert.equal(cur.status, "active");
    assert.equal(cur.failedAttempts, 0);
  });
  it("institución con 0 auxiliares: el periodo avanza sin cobro", async () => {
    store.aux.set("institution:inst-1", 1);
    const c = await startCheckout({ ...inst, actorId: "u", interval: "monthly", acceptTerms: true });
    await handlePaymentPageReturn("approved", signedReturn(c.orderNumber, c.fields.Amount));
    store.aux.set("institution:inst-1", 0);
    const s = (await store.getSub("institution", "inst-1"))!;
    const rep = await runBillingCycle(new Date(s.currentPeriodEnd!.getTime() + 1));
    assert.equal(rep.rolledFree, 1);
    assert.equal(calls.length, 0);
  });
  it("FREE_MODE encendido: el cron no cobra", async () => {
    const s = await activeDoctor();
    process.env.FREE_MODE = "1";
    try {
      assert.equal((await runBillingCycle(new Date(s.currentPeriodEnd!.getTime() + 1))).charged, 0);
    } finally {
      process.env.FREE_MODE = "0";
    }
    assert.equal(calls.length, 0);
  });
});

describe("AZUL cancelación, reembolso, admin", () => {
  it("cancelar: acceso hasta fin de periodo, luego canceled y token eliminado en AZUL", async () => {
    const s = await activeDoctor();
    await cancelSubscription(doc);
    assert.equal((await store.getSub("doctor", "doc-1"))!.status, "active");
    await runBillingCycle(new Date(s.currentPeriodEnd!.getTime() + 1));
    const cur = (await store.getSub("doctor", "doc-1"))!;
    assert.equal(cur.status, "canceled");
    assert.equal(cur.dataVaultToken, null);
    assert.match(calls[0].url, /\?ProcessDatavault$/);
    assert.equal(calls[0].body.TrxType, "DELETE");
  });
  it("reembolso con AzulOrderId y OriginalDate; nota de crédito; no dos veces", async () => {
    const s = await activeDoctor();
    const [p] = await store.listPayments(s.id);
    const r = await refundPayment(p.id, "admin@x");
    assert.equal(r.status, "refunded");
    assert.equal(calls[0].body.TrxType, "Refund");
    assert.equal(calls[0].body.AzulOrderId, "445566");
    assert.match(String(calls[0].body.OriginalDate), /^\d{8}$/);
    const refundRow = (await store.listPayments(s.id)).find((x) => x.kind === "refund")!;
    assert.equal(refundRow.totalCents, -p.totalCents);
    assert.match(refundRow.receiptNumber!, /^DRD-NC-/);
    assert.equal((await refundPayment(p.id, "admin@x")).status, "refunded");
    assert.equal(calls.filter((c) => c.body.TrxType === "Refund").length, 1);
  });
  it("Link de Pagos marcado como pagado activa y extiende; tasa del admin se guarda", async () => {
    await assert.rejects(markManualPaid({ ...doc, interval: "monthly", reference: " ", by: "a" }), (e: AzulError) => e.code === "REFERENCE_REQUIRED");
    const p = await markManualPaid({ ...doc, interval: "annual", reference: "LP-123", by: "admin@x" });
    assert.equal(p.status, "approved");
    assert.equal(p.planCents, 486 * 60 * 100);
    assert.equal((await store.getSub("doctor", "doc-1"))!.status, "active");
    const cfg = await savePricingOverride({ rate: "61.25", rateDate: "2026-11-02" }, "admin@x");
    assert.equal(cfg.rate, 61.25);
    assert.deepEqual(store.settings.get("pricing"), { rate: 61.25, rateDate: "2026-11-02" });
    await assert.rejects(savePricingOverride({ rate: "x", rateDate: "2026-11-02" }, "a"), (e: AzulError) => e.code === "BAD_RATE");
    setPricingOverride({ rate: 60, rateDate: "2026-10-30", annualMonths: 10 });
  });
});

describe("AZUL HTTP", () => {
  async function withApp(fn: (base: string) => Promise<void>) {
    const server: Server = await new Promise((r) => { const s = createApp().listen(0, "127.0.0.1", () => r(s)); });
    try {
      await fn(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
    } finally {
      server.close();
    }
  }
  const auth = (id: string) => ({ Authorization: `Bearer ${signToken({ sub: id, role: "doctor", email: `${id}@example.com` })}`, "Content-Type": "application/json" });

  it("suspendido: escribir 402, leer y pagos siguen", async () => {
    await activeDoctor();
    const s = (await store.getSub("doctor", "doc-1"))!;
    await store.updateSub(s.id, { status: "suspended" });
    await withApp(async (base) => {
      const w = await fetch(`${base}/doctors/me`, { method: "PATCH", headers: auth("doc-1"), body: "{}" });
      assert.equal(w.status, 402);
      assert.equal((await w.json()).code, "SUBSCRIPTION_SUSPENDED");
      const g = await fetch(`${base}/billing/azul`, { headers: auth("doc-1") });
      assert.equal(g.status, 200);
      const body = await g.json();
      assert.equal(body.subscription.status, "suspended");
      assert.equal(body.subscription.card.last4, "1111");
      assert.equal(JSON.stringify(body).includes("TOK-ABC"), false);
      const other = await fetch(`${base}/doctors/me`, { method: "PATCH", headers: auth("doc-2"), body: "{}" });
      assert.notEqual(other.status, 402);
    });
  });
  it("checkout HTTP exige términos; retorno redirige al área", async () => {
    await withApp(async (base) => {
      const no = await fetch(`${base}/billing/azul/checkout`, { method: "POST", headers: auth("doc-9"), body: JSON.stringify({ interval: "monthly" }) });
      assert.equal(no.status, 400);
      const ok = await fetch(`${base}/billing/azul/checkout`, { method: "POST", headers: auth("doc-9"), body: JSON.stringify({ interval: "monthly", acceptTerms: true, termsVersion: "1.3" }) });
      assert.equal(ok.status, 200);
      const c = await ok.json();
      const q = new URLSearchParams(signedReturn(c.orderNumber, c.fields.Amount));
      const r = await fetch(`${base}/billing/azul/return/approved?${q}`, { redirect: "manual" });
      assert.equal(r.status, 303);
      assert.equal(r.headers.get("location"), "https://web.test/area?seccion=plan&pago=approved");
    });
  });
  it("committed suspension immediately invalidates cached active access", async () => {
    const s = await activeDoctor();
    await withApp(async (base) => {
      const first = await fetch(`${base}/doctors/me`, { method: "PATCH", headers: auth("doc-1"), body: "{}" });
      assert.notEqual(first.status, 402);
      await store.updateSub(s.id, { status: "suspended" });
      const blocked = await fetch(`${base}/doctors/me`, { method: "PATCH", headers: auth("doc-1"), body: "{}" });
      assert.equal(blocked.status, 402);
    });
  });
  it("subscription lookup failure blocks business writes instead of allowing them", async () => {
    store.getSub = async () => { throw new Error("database down"); };
    await withApp(async (base) => {
      const r = await fetch(`${base}/doctors/me`, { method: "PATCH", headers: auth("doc-1"), body: "{}" });
      assert.equal(r.status, 503);
      assert.equal((await r.json()).code, "SUBSCRIPTION_UNAVAILABLE");
    });
  });
  it("admin sin sesión: 401", async () => {
    await withApp(async (base) => assert.equal((await fetch(`${base}/admin/azul`)).status, 401));
  });
});

it("v1.2: anual = 12 meses −10%: US$486 médico / US$108 por auxiliar; línea RNC oculta sin PUBLIC_RNC", async () => {
  const { quote, fillBusinessTokens, PRICING_CLAUSES_MD_RAW, PAYMENT_TERMS_DOCS } = await import("@doctoresrd/shared");
  const q = quote("doctor", 2, "annual", { rate: 60, rateDate: "2026-10-30", annualMonths: 3 });
  assert.equal(q.planUsd, 486);
  assert.equal(q.auxUsd, 216);
  assert.equal(quote("institution", 1, "annual", { rate: 60, rateDate: "2026-10-30", annualMonths: 10 }).auxUsd, 108);
  assert.match(PRICING_CLAUSES_MD_RAW, /Versión 1\.3 —/);
  assert.match(PRICING_CLAUSES_MD_RAW, /médico, US\$648\.00 por año; cada cuenta de auxiliar, US\$127\.44 por año/);
  const b = { name: "X", rnc: "", address: "Calle 1, República Dominicana", phone: "849", email: "c@d" } as never;
  for (const d of PAYMENT_TERMS_DOCS) assert.ok(!/RNC:|\{\{RNC\}\}/.test(fillBusinessTokens(d, b)));
  assert.match(fillBusinessTokens(PRICING_CLAUSES_MD_RAW, { ...(b as object), rnc: "123" } as never), /^RNC: 123$/m);
});

it("plan elegido al registrarse: se guarda (mensual/anual), se ignora lo inválido y nunca rompe", async () => {
  const { saveSignupPlan, getSignupPlan } = await import("../azul/signupPlan");
  setAzulStoreForTests(new MemoryAzulStore());
  assert.equal((await saveSignupPlan("doctor", "doc-plan-1", "annual"))?.interval, "annual");
  assert.equal((await getSignupPlan("doctor", "doc-plan-1"))?.interval, "annual");
  assert.equal(await saveSignupPlan("doctor", "doc-plan-2", "weekly"), null);
  assert.equal(await getSignupPlan("doctor", "doc-plan-2"), null);
  assert.equal((await saveSignupPlan("doctor", "doc-plan-3", "monthly"))?.interval, "monthly");
});

describe("AZUL fiscal: retención ITBIS 2% (NG 06-2023), e-CF y 607", () => {
  it("cada cobro con tarjeta guarda 2% del monto facturado; el reembolso lo revierte; totales netos", async () => {
    const { acquirerRetentionCents, azulTotals, build607, periodOf, F607_HEADER } = await import("../azul/fiscal");
    const s = await activeDoctor();
    const [p] = await store.listPayments(s.id);
    assert.equal(p.itbisRetainedCents, Math.round(p.totalCents * 0.02));
    assert.equal(acquirerRetentionCents(318600), 6372);
    const t = azulTotals([p]);
    assert.equal(t.itbisNetCents, p.itbisCents - p.itbisRetainedCents);
    const { rows, totals } = build607(await store.listPayments(), periodOf(p.paidAt!));
    assert.equal(rows.length, 1);
    const col = (n: string) => F607_HEADER.indexOf(n);
    assert.equal(rows[0][col("ITBIS Retenido por Terceros")], "0.00");
    assert.equal(rows[0][col("Retención ITBIS adquirente 2% (NG 06-2023, crédito IT-1)")], (p.itbisRetainedCents / 100).toFixed(2));
    assert.equal(rows[0][col("Tarjeta Débito/Crédito")], (p.totalCents / 100).toFixed(2));
    assert.equal(totals.itbisRetainedCents, p.itbisRetainedCents);
    await refundPayment(p.id, "admin@x");
    const r = (await store.listPayments(s.id)).find((x) => x.kind === "refund")!;
    assert.equal(r.itbisRetainedCents, -p.itbisRetainedCents);
    assert.equal(azulTotals(await store.listPayments()).itbisRetainedCents, 0);
  });
  it("manual: Link de Pagos retiene; transferencia no", async () => {
    const a = await markManualPaid({ ...doc, interval: "monthly", reference: "LP-1", by: "a" });
    assert.equal(a.itbisRetainedCents, Math.round(a.totalCents * 0.02));
    const b = await markManualPaid({ ...doc, interval: "monthly", reference: "TR-1", by: "a", viaCard: false });
    assert.equal(b.itbisRetainedCents, 0);
  });
  it("recibos no fiscales incluso con configuración e-CF; anual conserva todo su ITBIS", async () => {
    const prev = { e: process.env.DRD_ECF_ENABLED, r: process.env.PUBLIC_RNC };
    process.env.DRD_ECF_ENABLED = "1"; process.env.PUBLIC_RNC = "000000000";
    try {
      const c1 = await startCheckout({ ...doc, actorId: "doc-1", interval: "annual", acceptTerms: true });
      await handlePaymentPageReturn("approved", signedReturn(c1.orderNumber, c1.fields.Amount));
      const p1 = (await store.getPaymentByOrder(c1.orderNumber))!;
      assert.equal(p1.invoiceKind, "receipt");
      assert.equal(p1.itbisCents, quote("doctor", 0, "annual", getPricingConfig()).itbisCents);
      assert.equal((await store.listPayments()).filter((x) => x.kind !== "refund").length, 1);
      store.aux.set("institution:inst-2", 1);
      const c3 = await startCheckout({ ownerType: "institution", ownerId: "inst-2", actorId: "u", interval: "monthly", acceptTerms: true, buyerTaxId: "1-01-23456-7" });
      await handlePaymentPageReturn("approved", signedReturn(c3.orderNumber, c3.fields.Amount));
      const p3 = (await store.getPaymentByOrder(c3.orderNumber))!;
      assert.equal(p3.buyerTaxId, "101234567");
      assert.equal(p3.invoiceKind, "receipt");
      await refundPayment(p1.id, "admin@x");
      assert.equal((await store.listPayments()).find((x) => x.refundOfId === p1.id)!.invoiceKind, "receipt_refund");
    } finally {
      if (prev.e === undefined) delete process.env.DRD_ECF_ENABLED;
      else process.env.DRD_ECF_ENABLED = prev.e;
      if (prev.r === undefined) delete process.env.PUBLIC_RNC;
      else process.env.PUBLIC_RNC = prev.r;
    }
  });
});


describe("AZUL refund reservation", () => {
  it("concurrent requests make exactly one gateway refund", async () => {
    await activeDoctor();
    const p = (await store.listPayments())[0];
    let release!: () => void;
    const wait = new Promise<void>((r) => { release = r; });
    let entered!: () => void;
    const started = new Promise<void>((r) => { entered = r; });
    let refunds = 0;
    setAzulTransportForTests(async () => { refunds++; entered(); await wait; return OK(); });
    const first = refundPayment(p.id, "admin");
    await started;
    await assert.rejects(refundPayment(p.id, "admin"), (e: AzulError) => e.code === "ALREADY_REFUNDED");
    assert.equal((await store.listPayments()).find((x) => x.kind === "refund")!.status, "pending");
    release();
    await first;
    assert.equal(refunds, 1);
  });
  it("uncertain refund is retained and cannot call the gateway twice", async () => {
    await activeDoctor();
    const p = (await store.listPayments())[0];
    let refunds = 0;
    setAzulTransportForTests(async () => { refunds++; throw new Error("timeout"); });
    await assert.rejects(refundPayment(p.id, "admin"));
    await assert.rejects(refundPayment(p.id, "admin"), (e: AzulError) => e.code === "ALREADY_REFUNDED");
    assert.equal(refunds, 1);
    assert.equal((await store.listPayments()).find((x) => x.kind === "refund")!.status, "error");
    assert.equal((await store.getPayment(p.id))!.status, "approved");
  });
});

it("Compliance: web AZUL billing cannot import fiscal emission or create DGII documents", () => {
  const dir = join(__dirname, "../azul");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
    const source = readFileSync(join(dir, file), "utf8");
    assert.doesNotMatch(source, /(?:from|import\()\s*["'][^"']*(?:facturacion\/fiscal|dgii\/client)/, file);
    assert.doesNotMatch(source, /factFiscalDoc\.(?:create|upsert)|ECF(?:34)?-COLA-/, file);
  }
});

describe("AZUL legacy entitlements", () => {
  it("active, cancellation, past due, suspension and recovery sync existing rights", async () => {
    const d = getDoctor("doc-1")!;
    const s = await activeDoctor();
    assert.equal(d.subscriptionStatus, "active");
    assert.equal(getSubscriptionRecord(d.id).renewsAt, s.currentPeriodEnd!.toISOString());
    assert.equal(getPaymentGraceUntil(d.id), null);
    await cancelSubscription(doc);
    assert.equal(getSubscriptionRecord(d.id).cancelAtPeriodEnd, true);
    assert.equal(d.subscriptionStatus, "active");
    const failed = new Date("2026-11-01T12:00:00Z");
    await store.updateSub(s.id, { status: "past_due", pastDueSince: failed, cancelAtPeriodEnd: false });
    assert.equal(d.subscriptionStatus, "past_due");
    assert.equal(getPaymentGraceUntil(d.id), "2026-11-08T12:00:00.000Z");
    const listed = { ...d, verificationStatus: "verified", licenseVerifiedUntil: null };
    assert.equal(isPubliclyListedAt(listed, new Date("2026-11-02T12:00:00Z")), true);
    assert.equal(isPubliclyListedAt(listed, new Date("2026-11-09T12:00:00Z")), false);
    await store.updateSub(s.id, { status: "suspended" });
    assert.equal(getPaymentGraceUntil(d.id), "1970-01-01T00:00:00.000Z");
    await store.updateSub(s.id, { status: "active", pastDueSince: null });
    assert.equal(d.subscriptionStatus, "active");
    assert.equal(getPaymentGraceUntil(d.id), null);
    await store.updateSub(s.id, { status: "canceled" });
    assert.equal(d.subscriptionStatus, "canceled");
    assert.equal(getSubscriptionRecord(d.id).renewsAt, null);
  });
  it("annual maps to yearly and payment cannot reactivate a disabled doctor", async () => {
    const d = getDoctor("doc-1")!;
    const active = d.active;
    try {
      d.active = false;
      const p = await markManualPaid({ ...doc, interval: "annual", reference: "external", by: "admin" });
      assert.equal(getSubscriptionRecord(d.id).plan, "yearly");
      assert.equal(d.active, false);
      assert.equal(p.status, "approved");
    } finally { d.active = active; }
  });
  it("Prisma writes AZUL and legacy doctor fields in the same transaction", async () => {
    const s = await activeDoctor();
    let inTx = false;
    const writes: unknown[] = [];
    const db = { $transaction: async (fn: (tx: unknown) => unknown) => {
      inTx = true;
      try { return await fn({ azulSubscription: { update: async () => { assert.ok(inTx); return s; } }, doctor: { updateMany: async (a: unknown) => { assert.ok(inTx); writes.push(a); } } }); }
      finally { inTx = false; }
    } };
    await new PrismaAzulStore(() => db as never).updateSub(s.id, { status: "active" });
    assert.deepEqual(writes, [{ where: { id: s.ownerId }, data: legacyPlan(s) }]);
  });
});


describe("AZUL card retirement", () => {
  it("persists deletion before switching cards and awaits the gateway", async () => {
    const sub = await activeDoctor();
    await store.updateSub(sub.id, { status: "past_due" });
    const next = await startCheckout({ ...doc, actorId: "doc-1", interval: "monthly", acceptTerms: true });
    let release!: () => void, entered!: () => void;
    const hold = new Promise<void>((r) => { release = r; });
    const started = new Promise<void>((r) => { entered = r; });
    let done = false;
    setAzulTransportForTests(async (_url, body) => {
      assert.equal(body.TrxType, "DELETE");
      assert.equal(body.DataVaultToken, "TOK-ABC");
      assert.equal((await store.listSettings("token-delete:")).length, 1);
      assert.equal((await store.getSubById(sub.id))!.dataVaultToken, "NEW-TOKEN");
      entered(); await hold; return OK();
    });
    const pending = handlePaymentPageReturn("approved", signedReturn(next.orderNumber, next.fields.Amount, { DataVaultToken: "NEW-TOKEN" })).then(() => { done = true; });
    await started;
    assert.equal(done, false);
    release(); await pending;
    const jobs = await store.listSettings("token-delete:");
    assert.equal((jobs[0].value as { state: string }).state, "deleted");
    assert.equal(JSON.stringify(jobs).includes("TOK-ABC"), false, "retired token is removed from completed job");
  });
  it("records a failed deletion and retries the retired card, never the active card", async () => {
    const sub = await activeDoctor();
    await store.updateSub(sub.id, { status: "past_due" });
    const next = await startCheckout({ ...doc, actorId: "doc-1", interval: "monthly", acceptTerms: true });
    reply = () => DECLINE();
    assert.equal((await handlePaymentPageReturn("approved", signedReturn(next.orderNumber, next.fields.Amount, { DataVaultToken: "NEW-TOKEN" }))).outcome, "approved");
    let job = (await store.listSettings("token-delete:"))[0].value as { state: string; attempts: number; lastError: string };
    assert.equal(job.state, "pending"); assert.equal(job.attempts, 1); assert.equal(job.lastError, "AZUL_TOKEN_DELETE_FAILED");
    assert.equal((await store.getSubById(sub.id))!.dataVaultToken, "NEW-TOKEN");
    process.env.FREE_MODE = "1";
    try { await runBillingCycle(); assert.equal(calls.length, 1, "free-mode cron never contacts the gateway"); }
    finally { process.env.FREE_MODE = "0"; }
    reply = () => OK();
    await runBillingCycle();
    job = (await store.listSettings("token-delete:"))[0].value as typeof job;
    assert.equal(job.state, "deleted");
    assert.equal(calls.length, 2);
    assert.ok(calls.every((c) => c.body.DataVaultToken === "TOK-ABC"));
    await store.setSetting("token-delete:active", { subscriptionId: sub.id, token: "NEW-TOKEN", state: "pending" });
    await retryTokenDeletions();
    assert.equal(calls.length, 2);
  });
  it("cannot replace the pointer if persisting the deletion intent fails", async () => {
    const sub = await activeDoctor();
    await store.updateSub(sub.id, { status: "past_due" });
    const next = await startCheckout({ ...doc, actorId: "doc-1", interval: "monthly", acceptTerms: true });
    store.setSetting = async () => { throw new Error("database unavailable"); };
    await assert.rejects(handlePaymentPageReturn("approved", signedReturn(next.orderNumber, next.fields.Amount, { DataVaultToken: "NEW-TOKEN" })), /database unavailable/);
    assert.equal((await store.getSubById(sub.id))!.dataVaultToken, "TOK-ABC");
    assert.equal(calls.length, 0);
  });
});

describe("AZUL refunded paid-period reconciliation", () => {
  it("manual refund removes the only paid period and legacy entitlement without moving money", async () => {
    const p = await markManualPaid({ ...doc, interval: "monthly", reference: "manual-only", by: "admin" });
    assert.equal((await store.getSubById(p.subscriptionId))!.status, "active");
    await refundPayment(p.id, "admin");
    const sub = (await store.getSubById(p.subscriptionId))!;
    assert.equal(sub.status, "canceled"); assert.ok(+sub.currentPeriodEnd! <= Date.now());
    assert.equal(getDoctor("doc-1")!.subscriptionStatus, "canceled");
    assert.equal(getPaymentGraceUntil("doc-1"), null);
    assert.equal(calls.length, 0);
    await refundPayment(p.id, "admin");
    assert.equal((await store.listPayments()).filter((x) => x.kind === "refund").length, 1);
  });
  it("refund of an older payment never revokes a newer paid period", async () => {
    const old = await markManualPaid({ ...doc, interval: "monthly", reference: "old", by: "admin" });
    const newer = await markManualPaid({ ...doc, interval: "monthly", reference: "new", by: "admin" });
    await refundPayment(old.id, "admin");
    const sub = (await store.getSubById(newer.subscriptionId))!;
    assert.equal(sub.status, "active"); assert.equal(+sub.currentPeriodEnd!, +newer.periodEnd);
  });
  it("refund of prepaid time rolls back only to the earlier still-paid period", async () => {
    const old = await markManualPaid({ ...doc, interval: "monthly", reference: "old", by: "admin" });
    const newer = await markManualPaid({ ...doc, interval: "monthly", reference: "new", by: "admin" });
    await refundPayment(newer.id, "admin");
    let sub = (await store.getSubById(old.subscriptionId))!;
    assert.equal(sub.status, "active"); assert.equal(+sub.currentPeriodEnd!, +old.periodEnd);
    await refundPayment(old.id, "admin");
    sub = (await store.getSubById(old.subscriptionId))!;
    assert.equal(sub.status, "canceled"); assert.equal(calls.length, 0);
  });
  it("a confirmed gateway refund recovers after a local write failure without refunding again", async () => {
    const sub = await activeDoctor();
    const [p] = await store.listPayments(sub.id);
    const write = store.updatePayment.bind(store);
    store.updatePayment = async (id, patch) => { if (id === p.id && patch.status === "refunded") throw new Error("crash after refund"); return write(id, patch); };
    await assert.rejects(refundPayment(p.id, "admin"), /crash after refund/);
    assert.equal((await store.getPayment(p.id))!.status, "approved");
    assert.equal((await store.listPayments()).find((x) => x.kind === "refund")!.status, "approved");
    store.updatePayment = write;
    assert.equal((await refundPayment(p.id, "admin")).status, "refunded");
    assert.equal((await store.getSubById(sub.id))!.status, "canceled");
    assert.equal(calls.filter((c) => c.body.TrxType === "Refund").length, 1);
  });
  it("two refunds of distinct overlapping payments converge to revoked entitlement", async () => {
    const p = await markManualPaid({ ...doc, interval: "monthly", reference: "overlap", by: "admin" });
    const other = await store.createPayment({ ...p, id: "other-payment", orderNumber: "other-order" });
    assert.ok(other);
    await Promise.all([refundPayment(p.id, "admin"), refundPayment(other.id, "admin")]);
    assert.equal((await store.getSubById(p.subscriptionId))!.status, "canceled");
    assert.equal(calls.length, 0);
  });
});


describe("AZUL atomic checkout approval recovery", () => {
  it("a failed active-card write leaves payment pending and can retry the exact callback", async () => {
    const sub = await activeDoctor(); await store.updateSub(sub.id, { status: "past_due" });
    const checkout = await startCheckout({ ...doc, actorId: "doc-1", interval: "monthly", acceptTerms: true });
    const response = signedReturn(checkout.orderNumber, checkout.fields.Amount, { DataVaultToken: "NEW-TOKEN" });
    const update = store.updateSub.bind(store);
    store.updateSub = async (id, patch) => { await update(id, patch); throw new Error("crash saving card"); };
    await assert.rejects(handlePaymentPageReturn("approved", response), /crash saving card/);
    assert.equal((await store.getPaymentByOrder(checkout.orderNumber))!.status, "pending");
    assert.equal((await store.getSubById(sub.id))!.dataVaultToken, "TOK-ABC");
    assert.equal((await store.listSettings("token-delete:")).length, 0);
    assert.equal(calls.length, 0, "no token can be retired before the commit");
    store.updateSub = update;
    assert.equal((await handlePaymentPageReturn("approved", response)).outcome, "approved");
    assert.equal((await store.getSubById(sub.id))!.dataVaultToken, "NEW-TOKEN");
    assert.equal(calls.filter((c) => c.body.TrxType === "DELETE").length, 1);
  });
  it("two callbacks attach to one committed approval and retire the old card once", async () => {
    const sub = await activeDoctor(); await store.updateSub(sub.id, { status: "past_due" });
    const checkout = await startCheckout({ ...doc, actorId: "doc-1", interval: "monthly", acceptTerms: true });
    const response = signedReturn(checkout.orderNumber, checkout.fields.Amount, { DataVaultToken: "NEW-TOKEN" });
    const results = await Promise.all([handlePaymentPageReturn("approved", response), handlePaymentPageReturn("approved", response)]);
    assert.ok(results.every((r) => r.outcome === "approved"));
    assert.equal(calls.filter((c) => c.body.TrxType === "DELETE").length, 1);
    assert.equal((await store.getSubById(sub.id))!.dataVaultToken, "NEW-TOKEN");
  });
  it("an older callback cannot shorten a newer/prepaid entitlement", async () => {
    const sub = await activeDoctor(); await store.updateSub(sub.id, { status: "past_due" });
    const checkout = await startCheckout({ ...doc, actorId: "doc-1", interval: "monthly", acceptTerms: true });
    await markManualPaid({ ...doc, interval: "annual", reference: "newer-paid-period", by: "admin" });
    const paidEnd = (await store.getSubById(sub.id))!.currentPeriodEnd!;
    await handlePaymentPageReturn("approved", signedReturn(checkout.orderNumber, checkout.fields.Amount, { DataVaultToken: "NEW-TOKEN" }));
    assert.equal(+(await store.getSubById(sub.id))!.currentPeriodEnd!, +paidEnd);
  });
  it("cleanup selects pending jobs so a thousand completed jobs cannot starve a new retirement", async () => {
    const sub = await activeDoctor();
    for (let i = 0; i < 1005; i++) await store.setSetting(`token-delete:closed:${i}`, { state: "deleted" });
    await store.setSetting("token-delete:late", { state: "pending", subscriptionId: sub.id, token: "RETIRED-TOKEN" });
    assert.equal((await store.listSettings("token-delete:", true)).length, 1);
    await runBillingCycle();
    assert.equal(calls.length, 1); assert.equal(calls[0].body.DataVaultToken, "RETIRED-TOKEN");
    let query: any;
    const db = { azulSetting: { findMany: async (q: unknown) => { query = q; return []; } } };
    await new PrismaAzulStore(() => db as never).listSettings("token-delete:", true);
    assert.deepEqual(query.where.value, { path: ["state"], equals: "pending" });
  });
  it("Prisma commits paid status, active token, cleanup and legacy rights together or rolls all back", async () => {
    const sub = await activeDoctor(); await store.updateSub(sub.id, { status: "past_due" });
    const checkout = await startCheckout({ ...doc, actorId: "doc-1", interval: "monthly", acceptTerms: true });
    let payment = (await store.getPaymentByOrder(checkout.orderNumber))!, current = (await store.getSubById(sub.id))!;
    const jobs = new Map<string, unknown>(); let locked = false, fail = true, doctorWrites = 0;
    const db: any = {
      $queryRaw: async (sql: TemplateStringsArray) => { assert.match(sql.join("?"), /azul_subscriptions.*FOR UPDATE/); locked = true; return []; },
      azulPayment: { findUniqueOrThrow: async () => structuredClone(payment), update: async ({ data }: any) => { assert.ok(locked); payment = { ...payment, ...data }; return structuredClone(payment); } },
      azulSubscription: { findUniqueOrThrow: async () => { assert.ok(locked); return structuredClone(current); }, update: async ({ data }: any) => { assert.ok(locked); current = { ...current, ...data }; return structuredClone(current); } },
      azulSetting: { upsert: async ({ where, create }: any) => { assert.ok(locked); jobs.set(where.key, create.value); } },
      doctor: { updateMany: async () => { if (fail) throw new Error("legacy write failed"); doctorWrites++; } },
      $transaction: async (fn: (tx: any) => Promise<any>) => {
        const p = structuredClone(payment), s = structuredClone(current), saved = new Map(jobs);
        try { return await fn(db); } catch (err) { payment = p; current = s; jobs.clear(); for (const [k, v] of saved) jobs.set(k, v); throw err; } finally { locked = false; }
      },
    };
    const prisma = new PrismaAzulStore(() => db);
    const patch = { status: "active", dataVaultToken: "NEW-TOKEN", currentPeriodStart: payment.periodStart, currentPeriodEnd: payment.periodEnd };
    await assert.rejects(prisma.approveCheckout(payment.id, { status: "approved" }, patch), /legacy write failed/);
    assert.equal(payment.status, "pending"); assert.equal(current.dataVaultToken, "TOK-ABC"); assert.equal(jobs.size, 0);
    fail = false;
    assert.equal((await prisma.approveCheckout(payment.id, { status: "approved" }, patch)).applied, true);
    assert.equal(payment.status, "approved"); assert.equal(current.dataVaultToken, "NEW-TOKEN"); assert.equal(jobs.size, 1); assert.equal(doctorWrites, 1);
    assert.equal((await prisma.approveCheckout(payment.id, { status: "approved" }, { ...patch, dataVaultToken: "STALE-TOKEN" })).applied, false);
    assert.equal(current.dataVaultToken, "NEW-TOKEN");
  });
});
